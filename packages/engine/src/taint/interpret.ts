import ts from "typescript";
import { stepAt } from "../findings/collector.ts";
import { propertyName, unwrap } from "../project/origin.ts";
import { RULES } from "../rules/registry.ts";
import type { Confidence, PathStep, RuleId } from "../types.ts";
import type { Context, Sink } from "./context.ts";
import { assign, type Flow, join, lookup, lowest, type State, sameState, union } from "./flow.ts";
import { type Clear, type GuardEffect, PROVEN_BY } from "./guards.ts";
import { createSummaries, type ParamGuard, type ParamSink, type Summary } from "./summaries.ts";

const KNOWN_METHODS = new Set([
  "concat",
  "trim",
  "toLowerCase",
  "toUpperCase",
  "slice",
  "substring",
  "split",
  "join",
  "toString",
]); // prettier-ignore
const KNOWN_FUNCTIONS = new Set([
  "global:String",
  "global:URL",
  "global:URLSearchParams",
  "global:URLSearchParams.get",
  "global:URLSearchParams.getAll",
  "path:join",
  "path:resolve",
  "path:normalize",
]); // prettier-ignore
const SUBSCRIBED_SOURCE =
  /ActivatedRoute\.(?:queryParams|params|queryParamMap|paramMap|fragment)\.subscribe$/;
const ELEMENT_CALLBACKS = new Set(["map", "forEach", "filter", "reduce", "then"]);
const MUTATORS = new Set(["push", "unshift", "add", "set", "append"]);
const MAX_LOOP_PASSES = 5;
const CONVERSIONS = new Set([
  "global:Number",
  "global:parseInt",
  "global:parseFloat",
  "global:Boolean",
  "global:Number.parseInt",
  "global:Number.parseFloat",
]); // prettier-ignore

const ASSIGNMENTS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);
const PASSING = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.CommaToken,
]);

const ALL_RULES: RuleId[] = RULES.map((rule) => rule.id);

/** One function body being walked. */
interface Frame {
  returns: Flow[];
  /** The state at every point the function comes back from, with the value it answers. */
  exits: { answer: ts.Expression | undefined; state: State }[];
}

export function createInterpreter(context: Context) {
  const { origins, limits } = context;

  /** Where `break` and `continue` leave their state, innermost last. */
  let exits: State[][] = [];
  let state: State = new Map();
  let frame: Frame = { returns: [], exits: [] };
  /** Where parameter sinks go while a summary is being computed. */
  let summarySinks: ParamSink[] | undefined;

  const capped = (steps: PathStep[]) =>
    steps.length <= limits.maxPathSteps ? steps : [...steps.slice(0, limits.maxPathSteps - 1), steps.at(-1)!];

  const extend = (flows: Flow[], node: ts.Node): Flow[] => {
    if (flows.length === 0) return flows;
    const step = stepAt(node);
    return flows.map((flow) => {
      const last = flow.steps.at(-1)!;
      return last.file === step.file && last.line === step.line
        ? flow
        : { ...flow, steps: capped([...flow.steps, step]) };
    });
  };
  const degrade = (flows: Flow[], confidence: Confidence) =>
    flows.map((flow) => ({ ...flow, confidence: lowest(flow.confidence, confidence) }));

  /** `a.b["c"]` as a state key, or undefined when the expression is not a plain path. */
  function keyOf(expression: ts.Expression): string | undefined {
    const node = unwrap(expression);
    if (ts.isIdentifier(node)) {
      const declaration = origins.declarationOf(node);
      return declaration ? String(context.idOf(declaration)) : `g:${node.text}`;
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
    let name: string | undefined;
    if (ts.isPropertyAccessExpression(node)) name = node.name.text;
    else if (ts.isElementAccessExpression(node)) name = propertyName(node.argumentExpression);
    else return undefined;
    const base = keyOf((node as ts.PropertyAccessExpression).expression);
    return base === undefined || name === undefined ? undefined : `${base}.${name}`;
  }

  /** Source flows for each key that has been read as a source, so joins can restore them. */
  const sourceFlows = new Map<string, Flow[]>();
  const fallback = (key: string) => sourceFlows.get(key) ?? [];
  const merge = (a: State, b: State) => join(a, b, fallback);

  function sourceFlow(node: ts.Node, confidence: Confidence, suffix = ""): Flow[] {
    const step = stepAt(node);
    const id = `${step.file}:${step.line}:${step.text}${suffix}`;
    return [{ source: { kind: "external", id }, cleared: new Set(), confidence, steps: [step] }];
  }

  /** Records a finding for every flow that is still dangerous for this rule. */
  function report(
    { rule, sink }: Sink,
    node: ts.Node,
    flows: Flow[],
    value: ts.Expression,
    sinkArguments: readonly ts.Expression[],
    ceiling: Confidence = "high",
  ): void {
    const live = flows.filter((flow) => !flow.cleared.has(rule.id));
    if (live.length === 0) return;
    const { dependencyVersion } = context;
    const applies =
      sink.when?.({ node, value, arguments: sinkArguments, origins, dependencyVersion }) ?? true;
    if (applies === false) return;
    const note = applies === "unknown" ? sink.note : undefined;
    for (const flow of live) {
      const confidence = applies === "unknown" ? "low" : lowest(flow.confidence, ceiling);
      arrive({ rule, sink }, node, flow, confidence, capped([...flow.steps, stepAt(node)]), 0, note);
    }
  }

  /** A dangerous flow at a sink: a finding, or part of the summary if it starts at a parameter. */
  function arrive(
    entry: Sink,
    node: ts.Node,
    flow: Flow,
    confidence: Confidence,
    path: PathStep[],
    hops: number,
    note: string | undefined,
  ): void {
    const extra = note ? { note } : {};
    if (flow.source.kind === "external") {
      context.collector.add({ rule: entry.rule, sink: entry.sink, node, confidence, path, ...extra });
    } else {
      const { index: param } = flow.source;
      summarySinks?.push({
        param,
        entry,
        node,
        steps: path,
        cleared: flow.cleared,
        confidence,
        hops,
        ...extra,
      });
    }
  }

  function read(node: ts.Expression): Flow[] {
    const key = keyOf(node);
    if (key !== undefined) {
      const own = state.get(key);
      const inside = [...state].flatMap(([k, flows]) => (k.startsWith(`${key}.`) ? flows : []));
      if (own) return union(own, inside);
      if (key.includes(".")) {
        const outer = lookup(state, key);
        if (outer?.length) return outer;
      }
    }
    const source = context.sources.sourceOf(node);
    if (source) {
      const flows = sourceFlow(node, source.confidence);
      if (key !== undefined) sourceFlows.set(key, flows);
      return flows;
    }
    if (key !== undefined) {
      return union(...[...state].flatMap(([k, flows]) => (k.startsWith(`${key}.`) ? [flows] : [])));
    }
    return [];
  }

  /** Applies what a condition proved about the values it checked. */
  function clear(clears: Clear[]): void {
    for (const { target, rules, fact } of clears) {
      const key = keyOf(target);
      if (key === undefined) continue;
      const flows = read(target);
      const narrowed = flows.map((flow) => {
        const cleared = new Set([
          ...flow.cleared,
          ...(rules === "all" ? ALL_RULES : rules),
          ...(fact ? [fact] : []),
        ]);
        for (const [one, two, rule] of PROVEN_BY) if (cleared.has(one) && cleared.has(two)) cleared.add(rule);
        return { ...flow, cleared };
      });
      assign(state, key, narrowed);
    }
  }

  /** Evaluates `expression` as if `clears` hold, then joins that with the state before. */
  function under(clears: Clear[], expression: ts.Expression): Flow[] {
    const before = state;
    state = new Map(before);
    clear(clears);
    const flows = evaluate(expression);
    state = merge(before, state);
    return flows;
  }

  function bind(name: ts.BindingName, flows: Flow[], from: ts.Expression | undefined, at: ts.Node): void {
    if (ts.isIdentifier(name)) {
      const declaration = name.parent as ts.Declaration;
      assign(state, String(context.idOf(declaration)), extend(flows, at));
      return;
    }
    const base = from && keyOf(from);
    name.elements.forEach((element, index) => {
      if (ts.isOmittedExpression(element)) return;
      let value = flows;
      const property = ts.isObjectBindingPattern(name)
        ? propertyName(element.propertyName ?? element.name)
        : String(index);
      if (from && property !== undefined && !element.dotDotDotToken) {
        const source = context.sources.sourceOf(from);
        const known = base === undefined ? undefined : state.get(`${base}.${property}`);
        if (known) value = known;
        else if (!source && flows.length === 0 && ts.isObjectBindingPattern(name)) {
          // const { body } = req
          const access = base !== undefined && sourceFlows.get(`${base}.${property}`);
          value = access || destructuredSource(from, property) || flows;
        }
      }
      if (element.initializer) value = union(value, evaluate(element.initializer));
      bind(element.name, value, undefined, at);
    });
  }

  /** `const { body } = req` reads `req.body` without spelling it. */
  function destructuredSource(from: ts.Expression, property: string): Flow[] | undefined {
    const access = ts.factory.createPropertyAccessExpression(from, property);
    ts.setTextRange(access, from);
    (access as { parent: ts.Node }).parent = from.parent;
    const source = context.sources.sourceOf(access);
    if (!source) return undefined;
    return sourceFlow(from, source.confidence, `.${property}`);
  }

  function write(target: ts.Expression, flows: Flow[], at: ts.Node): void {
    const node = unwrap(target);
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) write(element, flows, at);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties)
        if (ts.isShorthandPropertyAssignment(property)) write(property.name, flows, at);
        else if (ts.isPropertyAssignment(property)) write(property.initializer, flows, at);
      return;
    }
    propertyWrite(node, flows, at);
    computedWrite(node, at);
    const key = keyOf(node);
    if (key !== undefined) assign(state, key, extend(flows, at));
    else if (ts.isElementAccessExpression(node)) {
      // list[i] = value taints the whole container
      const base = keyOf(node.expression);
      if (base !== undefined) assign(state, base, union(lookup(state, base) ?? [], extend(flows, at)));
    }
  }

  /** `element.innerHTML = x`, `location.href = x`, `window.location = x`. */
  function propertyWrite(target: ts.Expression, flows: Flow[], at: ts.Node): void {
    const name = ts.isPropertyAccessExpression(target)
      ? target.name.text
      : ts.isIdentifier(target)
        ? target.text
        : undefined;
    for (const entry of (name && context.propertySinks.get(name)) || []) {
      const { object, property } = entry.sink;
      const matches =
        object === undefined
          ? ts.isPropertyAccessExpression(target)
          : object === "global"
            ? origins.originOf(target) === `global:${property}`
            : ts.isPropertyAccessExpression(target) && origins.originOf(target.expression) === object;
      if (!matches || !ts.isBinaryExpression(at)) continue;
      report(entry, at, flows, at.right, [at.right]);
    }
  }

  /** A variable created with `Object.create(null)`. */
  function hasNoPrototype(expression: ts.Expression): boolean {
    const node = unwrap(expression);
    const declaration = ts.isIdentifier(node) ? origins.declarationOf(node) : undefined;
    const initial = declaration && ts.isVariableDeclaration(declaration) && declaration.initializer;
    return (
      !!initial &&
      ts.isCallExpression(initial) &&
      origins.originOf(initial.expression) === "global:Object.create" &&
      initial.arguments[0]?.kind === ts.SyntaxKind.NullKeyword
    );
  }

  /** `target[a][b] = value` with both keys from input reaches `Object.prototype`. */
  function computedWrite(target: ts.Expression, at: ts.Node): void {
    if (!ts.isElementAccessExpression(target)) return;
    const second = evaluate(target.argumentExpression);
    const outer = unwrap(target.expression);
    if (!ts.isElementAccessExpression(outer) || hasNoPrototype(outer.expression)) return;
    const first = evaluate(outer.argumentExpression);
    for (const entry of context.computedSinks) {
      if (!second.some((flow) => !flow.cleared.has(entry.rule.id))) continue;
      const value = outer.argumentExpression;
      report(entry, at, first, value, [value]);
    }
  }

  /** A call into a recursive copy that does not check key names. */
  function mergeCall(node: ts.Node, callee: ts.Expression, args: Flow[][], nodes: ts.Expression[]): void {
    const target = origins.resolveValue(callee);
    if (target?.kind !== "node" || !ts.isFunctionLike(target.node)) return;
    const index = context.mergedParameter(target.node);
    const value = index === undefined ? undefined : nodes[index];
    if (!value) return;
    for (const entry of context.computedSinks) report(entry, node, args[index!]!, value, nodes);
  }

  function walkFunction(fn: ts.FunctionLikeDeclaration, parameters: Flow[][] = []): Frame {
    const inner: Frame = { returns: [], exits: [] };
    if (!fn.body) return inner;
    const saved = { state, exits, frame };
    state = new Map(state);
    exits = [];
    frame = inner;
    fn.parameters.forEach((parameter, index) => {
      const flows = parameters[index];
      if (flows?.length) bind(parameter.name, flows, undefined, parameter);
    });
    if (ts.isBlock(fn.body)) {
      if (execute(fn.body)) inner.exits.push({ answer: undefined, state });
    } else {
      inner.returns.push(...evaluate(fn.body));
      inner.exits.push({ answer: fn.body, state });
    }
    ({ state, exits, frame } = saved);
    return inner;
  }

  const FALSY = new Set([ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword]);
  const answersNo = (answer: ts.Expression | undefined) =>
    !!answer && (FALSY.has(answer.kind) || /^(?:undefined|0)$/.test(answer.getText()));

  /** The rules a parameter is proven safe for in one exit state; none if it was reassigned. */
  function provenFor(exit: State, key: string, index: number): RuleId[] {
    const own = (lookup(exit, key) ?? []).filter(
      (flow) => flow.source.kind === "param" && flow.source.index === index,
    );
    if (own.length === 0) return [];
    return ALL_RULES.filter((rule) => own.every((flow) => flow.cleared.has(rule)));
  }

  function guardsOf(fn: ts.FunctionLikeDeclaration, walked: Frame): ParamGuard[] {
    const guards: ParamGuard[] = [];
    fn.parameters.forEach((parameter, index) => {
      if (!ts.isIdentifier(parameter.name)) return;
      const key = String(context.idOf(parameter));
      const common = (states: State[]) =>
        states.length === 0
          ? []
          : states
              .map((s) => provenFor(s, key, index))
              .reduce((a, b) => a.filter((rule) => b.includes(rule)));
      const always = common(walked.exits.map((exit) => exit.state));
      const yes = common(
        walked.exits
          .filter((exit) => !answersNo(exit.answer))
          .map((exit) => {
            if (!exit.answer) return exit.state;
            const saved = state;
            state = new Map(exit.state);
            clear(context.guardEffect(exit.answer).whenTrue);
            const after = state;
            state = saved;
            return after;
          }),
      );
      if (always.length) guards.push({ param: index, rules: always, holdsWhen: "no-throw" });
      if (yes.length) guards.push({ param: index, rules: yes, holdsWhen: "true" });
    });
    return guards;
  }

  const summarize = createSummaries((signature) => {
    const fn = signature as ts.FunctionLikeDeclaration;
    const saved = { state, exits, frame, summarySinks };
    // A summary depends only on the function, not on where it was first called from.
    state = new Map();
    summarySinks = [];
    const seeds = fn.parameters.map((parameter, index): Flow[] => [
      {
        source: { kind: "param", index, path: [] },
        cleared: new Set(),
        confidence: "high",
        steps: [stepAt(parameter)],
      },
    ]);
    const walked = walkFunction(fn, seeds);
    const summary: Summary = {
      sinks: summarySinks,
      returns: union(walked.returns),
      guards: guardsOf(fn, walked),
    };
    ({ state, exits, frame, summarySinks } = saved);
    return summary;
  });

  /** The function of the input that `callee` refers to, if it can be told. */
  function localFunction(callee: ts.Expression): ts.FunctionLikeDeclaration | undefined {
    const value = origins.resolveValue(callee);
    if (value?.kind !== "node" || !ts.isFunctionLike(value.node)) return undefined;
    const fn = value.node as ts.FunctionLikeDeclaration;
    return fn.body ? fn : undefined;
  }

  context.helperGuard = (node): GuardEffect => {
    const fn = localFunction(node.expression);
    const summary = fn && summarize(fn);
    const whenTrue = (summary?.guards ?? []).flatMap(({ param, rules }): Clear[] => {
      const target = node.arguments[param];
      return target ? [{ target, rules }] : [];
    });
    return { whenTrue, whenFalse: [] };
  };

  /** Applies a callee's summary to the arguments of one call, and returns what comes back. */
  function applySummary(summary: Summary, node: ts.Node, args: Flow[][], nodes: ts.Expression[]): Flow[] {
    for (const sink of summary.sinks) {
      for (const flow of args[sink.param] ?? []) {
        if (flow.cleared.has(sink.entry.rule.id)) continue;
        const cleared = new Set([...flow.cleared, ...sink.cleared]);
        if (cleared.has(sink.entry.rule.id)) continue;
        const hops = sink.hops + 1;
        const confidence = hops > limits.callDepth ? "low" : lowest(flow.confidence, sink.confidence);
        const path = capped([...flow.steps, stepAt(node), ...sink.steps]);
        arrive(sink.entry, sink.node, { ...flow, cleared }, confidence, path, hops, sink.note);
      }
    }
    // `assertAllowed(x);` proves something by returning at all
    clear(
      summary.guards.flatMap(({ param, rules, holdsWhen }): Clear[] => {
        const target = nodes[param];
        return target && holdsWhen === "no-throw" ? [{ target, rules }] : [];
      }),
    );
    return union(
      ...summary.returns.map((result): Flow[] => {
        if (result.source.kind === "external") return [result];
        return (args[result.source.index] ?? []).map((flow) => ({
          ...flow,
          cleared: new Set([...flow.cleared, ...result.cleared]),
          confidence: lowest(flow.confidence, result.confidence),
          steps: extend([flow], node)[0]!.steps,
        }));
      }),
    );
  }

  function walkClass(node: ts.ClassLikeDeclaration): void {
    for (const member of node.members) {
      if (ts.isPropertyDeclaration(member) && member.initializer) evaluate(member.initializer);
      else if (ts.isFunctionLike(member)) walkFunction(member as ts.FunctionLikeDeclaration);
    }
  }

  function call(node: ts.CallExpression | ts.NewExpression): Flow[] {
    const callee = unwrap(node.expression);
    const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
    let receiver: Flow[] = [];
    if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))
      receiver = evaluate(callee.expression);
    else if (!ts.isIdentifier(callee)) evaluate(callee);

    const nodes = [...(node.arguments ?? [])];
    const origin = origins.originOf(callee);
    // Response methods are recognised by what they are called on, not by an import.
    const response = ts.isPropertyAccessExpression(callee)
      ? context.sources.responseConfidence(callee.expression)
      : undefined;
    const sinkKey = response ? `express:response.${method}` : origin;
    const subscribed = !!origin && SUBSCRIBED_SOURCE.test(origin);
    const elementCallback = method !== undefined && ELEMENT_CALLBACKS.has(method);

    const args = nodes.map((argument) => {
      const value = unwrap(argument);
      if (!ts.isArrowFunction(value) && !ts.isFunctionExpression(value)) return evaluate(argument);
      const parameters = subscribed
        ? [sourceFlow(node, "high")]
        : !elementCallback
          ? []
          : method === "reduce"
            ? [[], receiver]
            : [receiver];
      walkFunction(value, parameters);
      return [];
    });

    for (const key of [sinkKey, method && `*.${method}`]) {
      for (const entry of (key && context.callSinks.get(key)) || []) {
        for (const index of entry.sink.args) {
          const value = nodes[index];
          if (value) report(entry, node, args[index]!, value, nodes, response ?? "high");
        }
      }
    }

    mergeCall(node, callee, args, nodes);

    const local = ts.isCallExpression(node) ? localFunction(callee) : undefined;
    const summary = local && summarize(local);
    if (summary) return applySummary(summary, node, args, nodes);
    // What a query or a request answers is not the text that was sent to it.
    if (sinkKey && context.callSinks.has(sinkKey)) return [];

    const everything = union(receiver, ...args);
    if (method && MUTATORS.has(method) && ts.isPropertyAccessExpression(callee)) {
      const key = keyOf(callee.expression);
      const added = union(...args);
      if (key !== undefined && added.length) assign(state, key, union(receiver, added));
    }
    const source = context.sources.sourceOf(node);
    if (source) return sourceFlow(node, source.confidence);
    if (origin && CONVERSIONS.has(origin)) return [];
    const escapes = origin ? context.sanitizers.get(origin) : undefined;
    if (escapes)
      return everything.map((flow) => ({ ...flow, cleared: new Set([...flow.cleared, ...escapes]) }));
    if (origin && KNOWN_FUNCTIONS.has(origin)) return everything;
    if ((method && KNOWN_METHODS.has(method)) || elementCallback) return everything;
    return degrade(everything, "low");
  }

  function evaluate(expression: ts.Expression): Flow[] {
    const node = expression;
    if (ts.isIdentifier(node)) return read(node);
    if (ts.isPropertyAccessExpression(node)) {
      if (keyOf(node) === undefined) {
        const base = evaluate(node.expression);
        return union(read(node), base);
      }
      return read(node);
    }
    if (ts.isElementAccessExpression(node)) {
      evaluate(node.argumentExpression);
      return keyOf(node) === undefined ? union(read(node), evaluate(node.expression)) : read(node);
    }
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
      return evaluate(node.expression);
    if (ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isSpreadElement(node))
      return evaluate(node.expression);
    if (ts.isTemplateExpression(node))
      return union(...node.templateSpans.map((span) => evaluate(span.expression)));
    if (ts.isTaggedTemplateExpression(node)) {
      evaluate(node.tag);
      return ts.isTemplateExpression(node.template) ? degrade(evaluate(node.template), "low") : [];
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (ASSIGNMENTS.has(operator)) {
        const right = evaluate(node.right);
        const value = operator === ts.SyntaxKind.EqualsToken ? right : union(evaluate(node.left), right);
        write(node.left, value, node);
        return value;
      }
      const left = evaluate(node.left);
      const right =
        operator === ts.SyntaxKind.AmpersandAmpersandToken
          ? under(context.guardEffect(node.left).whenTrue, node.right)
          : operator === ts.SyntaxKind.BarBarToken
            ? under(context.guardEffect(node.left).whenFalse, node.right)
            : evaluate(node.right);
      if (operator === ts.SyntaxKind.CommaToken) return right;
      return PASSING.has(operator) ? union(left, right) : [];
    }
    if (ts.isConditionalExpression(node)) {
      evaluate(node.condition);
      const effect = context.guardEffect(node.condition);
      const before = new Map(state);
      clear(effect.whenTrue);
      const whenTrue = evaluate(node.whenTrue);
      const afterTrue = state;
      state = before;
      clear(effect.whenFalse);
      const whenFalse = evaluate(node.whenFalse);
      state = merge(afterTrue, state);
      return union(whenTrue, whenFalse);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return call(node);
    if (ts.isObjectLiteralExpression(node)) {
      return union(
        ...node.properties.map((property) => {
          if (ts.isPropertyAssignment(property)) return evaluate(property.initializer);
          if (ts.isShorthandPropertyAssignment(property)) return read(property.name);
          if (ts.isSpreadAssignment(property)) return evaluate(property.expression);
          walkFunction(property);
          return [];
        }),
      );
    }
    if (ts.isArrayLiteralExpression(node)) return union(...node.elements.map(evaluate));
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      jsx(node);
      return [];
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      walkFunction(node);
      return [];
    }
    if (ts.isClassExpression(node)) {
      walkClass(node);
      return [];
    }
    // literals, typeof, !x, -x, x++: nothing flows out, but the operands still run
    ts.forEachChild(node, (child) => {
      if (ts.isExpression(child)) evaluate(child);
    });
    return [];
  }

  function jsx(node: ts.Node): void {
    if (ts.isJsxAttribute(node)) {
      const value = node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression;
      if (!value) return;
      const flows = evaluate(value);
      for (const entry of context.jsxSinks.get(node.name.getText()) ?? [])
        report(entry, node, flows, value, [value]);
    } else if (ts.isJsxExpression(node) || ts.isJsxSpreadAttribute(node)) {
      if (node.expression) evaluate(node.expression);
    } else ts.forEachChild(node, jsx);
  }

  /** Runs one of the branches from a copy of the current state; undefined means it left. */
  function branch(statement: ts.Statement | undefined, from: State, clears: Clear[] = []): State | undefined {
    state = new Map(from);
    clear(clears);
    const live = statement ? execute(statement) : true;
    return live ? state : undefined;
  }

  function settle(states: (State | undefined)[]): boolean {
    const alive = states.filter((s) => s !== undefined);
    if (alive.length === 0) return false;
    state = alive.reduce(merge);
    return true;
  }

  function loop(body: ts.Statement, each: () => void): boolean {
    const collected: State[] = [];
    exits.push(collected);
    let current = state;
    for (let pass = 0; pass < MAX_LOOP_PASSES; pass++) {
      state = new Map(current);
      each();
      const live = execute(body);
      const next = [live ? state : undefined, ...collected.splice(0)]
        .filter((s) => s !== undefined)
        .reduce(merge, current);
      const stable = sameState(next, current);
      current = next;
      if (stable) break;
    }
    exits.pop();
    state = current;
    return true;
  }

  function declare(list: ts.VariableDeclarationList): void {
    for (const declaration of list.declarations) {
      const { initializer, name } = declaration;
      if (!initializer) continue;
      bind(name, evaluate(initializer), initializer, declaration);
    }
  }

  /** Returns false when control leaves (return, throw, break, continue, process.exit). */
  function execute(node: ts.Statement): boolean {
    if (ts.isBlock(node) || ts.isModuleBlock(node)) {
      let live = true;
      for (const statement of node.statements) {
        if (live) live = execute(statement);
        else if (ts.isFunctionDeclaration(statement)) execute(statement); // hoisted
      }
      return live;
    }
    if (ts.isVariableStatement(node)) {
      declare(node.declarationList);
      return true;
    }
    if (ts.isExpressionStatement(node)) {
      evaluate(node.expression);
      const expression = unwrap(node.expression);
      return !(
        ts.isCallExpression(expression) && origins.originOf(expression.expression) === "global:process.exit"
      );
    }
    if (ts.isReturnStatement(node)) {
      if (node.expression) frame.returns.push(...evaluate(node.expression));
      frame.exits.push({ answer: node.expression, state: new Map(state) });
      return false;
    }
    if (ts.isThrowStatement(node)) {
      evaluate(node.expression);
      return false;
    }
    if (ts.isBreakStatement(node) || ts.isContinueStatement(node)) {
      exits.at(-1)?.push(new Map(state));
      return false;
    }
    if (ts.isIfStatement(node)) {
      evaluate(node.expression);
      const before = state;
      const effect = context.guardEffect(node.expression);
      return settle([
        branch(node.thenStatement, before, effect.whenTrue),
        branch(node.elseStatement, before, effect.whenFalse),
      ]);
    }
    if (ts.isSwitchStatement(node)) {
      evaluate(node.expression);
      const before = state;
      const collected: State[] = [];
      exits.push(collected);
      let fallthrough: State | undefined;
      for (const clause of node.caseBlock.clauses) {
        state = fallthrough ? merge(fallthrough, before) : new Map(before);
        if (ts.isCaseClause(clause)) evaluate(clause.expression);
        let live = true;
        for (const statement of clause.statements) if (live) live = execute(statement);
        fallthrough = live ? state : undefined;
      }
      exits.pop();
      const fallsOut = node.caseBlock.clauses.some(ts.isDefaultClause) ? undefined : before;
      return settle([fallthrough, fallsOut, ...collected]);
    }
    if (ts.isForStatement(node)) {
      if (node.initializer) {
        if (ts.isVariableDeclarationList(node.initializer)) declare(node.initializer);
        else evaluate(node.initializer);
      }
      return loop(node.statement, () => {
        if (node.condition) evaluate(node.condition);
        if (node.incrementor) evaluate(node.incrementor);
      });
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      const source = evaluate(node.expression);
      const flows = ts.isForOfStatement(node) ? source : [];
      return loop(node.statement, () => {
        if (ts.isVariableDeclarationList(node.initializer))
          for (const declaration of node.initializer.declarations)
            bind(declaration.name, flows, undefined, node);
        else write(node.initializer, flows, node);
      });
    }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node))
      return loop(node.statement, () => void evaluate(node.expression));
    if (ts.isTryStatement(node)) {
      const before = state;
      const tried = branch(node.tryBlock, before);
      let caught: State | undefined;
      if (node.catchClause) caught = branch(node.catchClause.block, tried ? merge(before, tried) : before);
      const live = settle([tried, caught]);
      if (!node.finallyBlock) return live;
      if (!live) state = before;
      return execute(node.finallyBlock) && live;
    }
    if (ts.isFunctionDeclaration(node)) walkFunction(node);
    else if (ts.isClassDeclaration(node)) walkClass(node);
    else if (ts.isLabeledStatement(node)) return execute(node.statement);
    else if (ts.isExportAssignment(node)) evaluate(node.expression);
    else if (ts.isModuleDeclaration(node) && node.body && ts.isModuleBlock(node.body))
      return execute(node.body);
    return true;
  }

  return {
    analyzeFile(file: ts.SourceFile): void {
      state = new Map();
      exits = [];
      frame = { returns: [], exits: [] };
      summarySinks = undefined;
      for (const statement of file.statements) execute(statement);
    },
  };
}
