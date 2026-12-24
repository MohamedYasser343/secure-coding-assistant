import ts from "typescript";
import { stepAt } from "../findings/collector.ts";
import { propertyName, unwrap } from "../project/origin.ts";
import { RULES } from "../rules/registry.ts";
import type { Confidence, PathStep, RuleId } from "../types.ts";
import type { Context, Sink } from "./context.ts";
import { assign, type Flow, join, lookup, lowest, type State, sameState, union } from "./flow.ts";
import { type Clear, type GuardEffect, PROVEN_BY } from "./guards.ts";
import { CLIENT_CHOSEN, SERVER_CHOSEN, type Source } from "./sources.ts";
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
/** Methods that hand back text of the receiver; an argument says where or how often, not what. */
const RECEIVER_METHODS = new Set([
  "substr",
  "trimStart",
  "trimEnd",
  "at",
  "charAt",
  "repeat",
  "reverse",
  "flat",
  "sort",
  "toLocaleLowerCase",
  "toLocaleUpperCase",
  "normalize",
]); // prettier-ignore
const ENCODINGS = /^(?:hex|base64|base64url)$/;
/** Nothing but words and the space between them: removing these cannot be meant to make input safe. */
const WORDS = /^\/(?:[A-Za-z0-9 ]|\\[stnr]|[+*?])+\/[a-z]*$/;
const KNOWN_FUNCTIONS = new Set([
  "global:String",
  "global:URL",
  "global:URLSearchParams",
  "global:URLSearchParams.get",
  "global:URLSearchParams.getAll",
  "path:join",
  "path:resolve",
  "path:normalize",
  "global:JSON.parse",
  "global:decodeURIComponent",
  "global:decodeURI",
  "global:Buffer.from",
  "buffer:Buffer.from",
  "global:Object.values",
  "global:Object.entries",
]); // prettier-ignore
const SUBSCRIBED_SOURCE =
  /ActivatedRoute\.(?:queryParams|params|queryParamMap|paramMap|fragment)\.subscribe$/;
/** Methods that call their callback with the receiver's elements (or value). */
const ELEMENT_CALLBACKS = new Set(["map", "flatMap", "forEach", "filter", "reduce", "then"]);
/** Also given elements, but only an array method when a function comes first: not `Model.find(query)`. */
const SEARCH_CALLBACKS = new Set(["some", "every", "find", "findIndex", "findLast", "findLastIndex", "sort"]);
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

/** What an object literal holds, property by property. */
interface Shape {
  /** Spreads, computed keys and methods: could be any property. */
  rest: Flow[];
  properties: Map<string, Flow[]>;
}

/** Somewhere `break` or `continue` can go. */
interface Target {
  kind: "loop" | "switch" | "label";
  labels: string[];
  /** The state at each jump here. */
  states: State[];
  /** For a loop, `states` holds the breaks and this the continues, which still meet the condition. */
  continues: State[];
}

/** One function body being walked. */
interface Frame {
  returns: Flow[];
  /** The state at every point the function comes back from, with the value it answers. */
  exits: { answer: ts.Expression | undefined; state: State }[];
}

const isAsync = (fn: ts.Node) =>
  ts.canHaveModifiers(fn) &&
  !!ts.getModifiers(fn)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);

/**
 * Whether what `fn` proves has been proven where `call` stands. An async function has only
 * started until it is awaited, here or by the caller of the async function that returns it.
 */
function settled(fn: ts.Node, call: ts.Node): boolean {
  if (!isAsync(fn)) return true;
  let node = call;
  while (
    ts.isParenthesizedExpression(node.parent) ||
    ts.isAsExpression(node.parent) ||
    ts.isNonNullExpression(node.parent) ||
    ts.isSatisfiesExpression(node.parent)
  )
    node = node.parent;
  const { parent } = node;
  if (ts.isAwaitExpression(parent)) return true;
  if (ts.isArrowFunction(parent)) return parent.body === node && isAsync(parent);
  if (!ts.isReturnStatement(parent)) return false;
  // a CommonJS file may return from outside any function
  const outer = ts.findAncestor(parent, ts.isFunctionLike);
  return !!outer && isAsync(outer);
}

export function createInterpreter(context: Context) {
  const { origins, limits } = context;

  /** Where `break` and `continue` can leave their state, innermost last. */
  let exits: Target[] = [];
  /** Labels waiting for the loop or switch they are written on. */
  let labels: string[] = [];
  let state: State = new Map();
  let frame: Frame = { returns: [], exits: [] };
  /** Where parameter sinks go while a summary is being computed. */
  let summarySinks: ParamSink[] | undefined;

  const shapes = new WeakMap<ts.Node, Shape>();

  /** Assigns a variable, keeping the properties of an object literal apart. */
  function store(key: string, flows: Flow[], from: ts.Expression | undefined, at: ts.Node): void {
    const shape = from && shapes.get(unwrap(from));
    if (!shape) {
      assign(state, key, extend(flows, at));
      return;
    }
    assign(state, key, extend(shape.rest, at));
    for (const [name, value] of shape.properties) assign(state, `${key}.${name}`, extend(value, at));
  }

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
  let sourceFlows = new Map<string, Flow[]>();
  const fallback = (key: string) => sourceFlows.get(key) ?? [];
  const merge = (a: State, b: State) => join(a, b, fallback);

  function sourceFlow(node: ts.Node, { confidence, upload }: Source, suffix = ""): Flow[] {
    const step = stepAt(node);
    const id = `${step.file}:${step.line}:${step.text}${suffix}`;
    const source = { kind: "external" as const, id, ...(upload ? { upload } : {}) };
    return [{ source, cleared: new Set(), confidence, steps: [step] }];
  }

  /** Records a finding for every flow that is still dangerous for this rule. */
  function report(
    { rule, sink }: Sink,
    node: ts.Node,
    flows: Flow[],
    value: ts.Expression,
    sinkArguments: readonly ts.Expression[],
    ceiling: Confidence = "high",
    also?: Flow[],
  ): void {
    const shape = sink.kind === "call" && sink.pick ? shapes.get(unwrap(value)) : undefined;
    const reaching = shape
      ? union(
          shape.rest,
          ...(sink as { pick: string[] }).pick.map((name) => shape.properties.get(name) ?? []),
        )
      : flows;
    const live = reaching.filter((flow) => !flow.cleared.has(rule.id));
    if (live.length === 0) return;
    const { dependencyVersion } = context;
    const isInput = (expression: ts.Expression) =>
      evaluate(expression).some((flow) => !flow.cleared.has(rule.id));
    const applies =
      sink.when?.({ node, value, arguments: sinkArguments, origins, isInput, dependencyVersion }) ?? true;
    if (applies === false) return;
    const note = applies === "unknown" ? sink.note : undefined;
    for (const flow of live) {
      const confidence = applies === "unknown" ? "low" : lowest(flow.confidence, ceiling);
      arrive({ rule, sink }, node, flow, confidence, capped([...flow.steps, stepAt(node)]), 0, note, also);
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
    also?: Flow[],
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
        ...(also ? { also } : {}),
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
      const flows = sourceFlow(node, source);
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
        for (const [facts, rule] of PROVEN_BY) if (facts.every((f) => cleared.has(f))) cleared.add(rule);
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

  /**
   * `file.path` of an upload is where the server put it, not anything the client said; `file.originalname`
   * is the client's, wherever it is stored next. A parameter may turn out to be an upload, so it is only
   * marked, for the caller to decide.
   */
  function readPart(property: string, flows: Flow[]): Flow[] {
    if (SERVER_CHOSEN.has(property))
      return flows.flatMap((flow): Flow[] => {
        if (flow.source.kind === "param")
          return [{ ...flow, cleared: new Set([...flow.cleared, "server-part"]) }];
        return flow.source.upload ? [] : [flow];
      });
    if (!CLIENT_CHOSEN.has(property)) return flows;
    return flows.map((flow) =>
      flow.source.kind === "external" && flow.source.upload
        ? { ...flow, source: { kind: "external", id: flow.source.id } }
        : flow,
    );
  }

  /** Whether `flow`, given for a parameter, is an upload of which the function reads the server's part. */
  const serverPart = (flow: Flow, cleared: ReadonlySet<string>) =>
    cleared.has("server-part") && flow.source.kind === "external" && !!flow.source.upload;

  function bind(name: ts.BindingName, flows: Flow[], from: ts.Expression | undefined, at: ts.Node): void {
    if (ts.isIdentifier(name)) {
      const declaration = name.parent as ts.Declaration;
      store(String(context.idOf(declaration)), flows, from, at);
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
      if (property !== undefined) value = readPart(property, value);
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
    return sourceFlow(from, source, `.${property}`);
  }

  function write(target: ts.Expression, flows: Flow[], at: ts.Node, from?: ts.Expression): void {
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
    // a branch that leaves a source alone must still carry it past the join, read before or not
    if (key !== undefined && !sourceFlows.has(key)) {
      const source = context.sources.sourceOf(node);
      if (source) sourceFlows.set(key, sourceFlow(node, source));
    }
    if (key !== undefined) store(key, flows, from, at);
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
      const live = second.filter((flow) => !flow.cleared.has(entry.rule.id));
      if (live.length === 0) continue;
      const value = outer.argumentExpression;
      // while the second key is only a parameter, it is for the callers to say whether it is input
      const also = live.every((flow) => flow.source.kind === "param") ? live : undefined;
      report(entry, at, first, value, [value], "high", also);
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

  /** `runsHere`: called before the surrounding code goes on, so what it writes is seen there. */
  function walkFunction(fn: ts.FunctionLikeDeclaration, parameters: Flow[][] = [], runsHere = false): Frame {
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
    if (runsHere) state = inner.exits.map((exit) => exit.state).reduce(merge, state);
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
    const saved = { state, exits, frame, summarySinks, sourceFlows };
    // A summary depends only on the function, not on where it was first called from.
    state = new Map();
    sourceFlows = new Map();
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
    ({ state, exits, frame, summarySinks, sourceFlows } = saved);
    return summary;
  });

  /** The function of the input that `callee` refers to, if it can be told. */
  function localFunction(callee: ts.Expression): ts.FunctionLikeDeclaration | undefined {
    const value = origins.callableOf(callee);
    if (value?.kind !== "node" || !ts.isFunctionLike(value.node)) return undefined;
    const fn = value.node as ts.FunctionLikeDeclaration;
    return fn.body ? fn : undefined;
  }

  /** The constructor of the input that `new callee()` runs. */
  function localConstructor(callee: ts.Expression): ts.FunctionLikeDeclaration | undefined {
    const value = origins.callableOf(callee);
    if (value?.kind !== "node" || !ts.isClassLike(value.node)) return undefined;
    const declared = origins.constructorOf(value.node);
    return declared?.body ? declared : undefined;
  }

  const isFunction = (argument: ts.Expression) => {
    const value = unwrap(argument);
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || localFunction(value)) return true;
    // `find(Boolean)`
    const origin = origins.originOf(value);
    return !!origin && (CONVERSIONS.has(origin) || origin === "global:String");
  };

  /** What `receiver.filter(callback)` lets through. */
  function filtered(callback: ts.Expression, receiver: Flow[]): Flow[] {
    const value = unwrap(callback);
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) {
      // a promise is truthy, so an async predicate keeps everything
      if (isAsync(value)) return receiver;
      const [parameter] = value.parameters;
      const only = ts.isBlock(value.body) ? value.body.statements : undefined;
      const test = !ts.isBlock(value.body)
        ? value.body
        : only?.length === 1 && ts.isReturnStatement(only[0]!)
          ? only[0].expression
          : undefined;
      if (!parameter || !ts.isIdentifier(parameter.name) || !test) return receiver;
      const saved = state;
      state = new Map(state);
      bind(parameter.name, receiver, undefined, parameter);
      clear(context.guardEffect(test).whenTrue);
      const kept = lookup(state, String(context.idOf(parameter))) ?? receiver;
      state = saved;
      return kept;
    }
    const fn = localFunction(value);
    const proven = (fn && summarize(fn))?.guards.filter((guard) => guard.param === 0) ?? [];
    const rules = proven.flatMap((guard) => guard.rules);
    if (!rules.length || isAsync(fn!)) return receiver;
    return receiver.map((flow) => ({ ...flow, cleared: new Set([...flow.cleared, ...rules]) }));
  }

  /** The value of `map`, `reduce` and `then` is whatever their callback answers. */
  function answerOf(
    callback: ts.Expression,
    walked: Frame | undefined,
    receiver: Flow[],
    given: Flow[][],
    node: ts.Node,
  ): Flow[] {
    if (walked) return union(walked.returns);
    const origin = origins.originOf(callback);
    if (origin && CONVERSIONS.has(origin)) return [];
    if (origin === "global:String") return receiver;
    const escapes = origin ? context.sanitizers.get(origin) : undefined;
    if (escapes)
      return receiver.map((flow) => ({ ...flow, cleared: new Set([...flow.cleared, ...escapes]) }));
    const fn = localFunction(callback);
    const summary = fn && summarize(fn);
    if (summary) return applySummary(summary, fn!, node, given, []);
    return degrade(receiver, "low");
  }

  context.helperGuard = (node): GuardEffect => {
    const fn = localFunction(node.expression);
    const summary = fn && settled(fn, node) ? summarize(fn) : undefined;
    const whenTrue = (summary?.guards ?? []).flatMap(({ param, rules }): Clear[] => {
      const target = node.arguments[param];
      return target ? [{ target, rules }] : [];
    });
    return { whenTrue, whenFalse: [] };
  };

  /** Applies a callee's summary to the arguments of one call, and returns what comes back. */
  function applySummary(
    summary: Summary,
    fn: ts.FunctionLikeDeclaration,
    node: ts.Node,
    args: Flow[][],
    nodes: ts.Expression[],
  ): Flow[] {
    for (const sink of summary.sinks) {
      // `put(k, "fixed")` settles it; anything less certain keeps the finding
      const written = sink.also?.every((other) => {
        const argument = other.source.kind === "param" ? nodes[other.source.index] : undefined;
        return !!argument && (ts.isStringLiteralLike(argument) || ts.isNumericLiteral(argument));
      });
      if (written) continue;
      const needed = sink.also?.flatMap((other) =>
        other.source.kind === "param" ? (args[other.source.index] ?? []) : [other],
      );
      const also =
        needed?.length && needed.every((flow) => flow.source.kind === "param") ? needed : undefined;
      for (const flow of args[sink.param] ?? []) {
        if (flow.cleared.has(sink.entry.rule.id) || serverPart(flow, sink.cleared)) continue;
        const cleared = new Set([...flow.cleared, ...sink.cleared]);
        if (cleared.has(sink.entry.rule.id)) continue;
        const hops = sink.hops + 1;
        const confidence = hops > limits.callDepth ? "low" : lowest(flow.confidence, sink.confidence);
        const path = capped([...flow.steps, stepAt(node), ...sink.steps]);
        arrive(sink.entry, sink.node, { ...flow, cleared }, confidence, path, hops, sink.note, also);
      }
    }
    // `assertAllowed(x);` proves something by returning at all
    clear(
      (settled(fn, node) ? summary.guards : []).flatMap(({ param, rules, holdsWhen }): Clear[] => {
        const target = nodes[param];
        return target && holdsWhen === "no-throw" ? [{ target, rules }] : [];
      }),
    );
    return union(
      ...summary.returns.map((result): Flow[] => {
        if (result.source.kind === "external") return [result];
        const given = (args[result.source.index] ?? []).filter((flow) => !serverPart(flow, result.cleared));
        return given.map((flow) => ({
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

  /** Positions in a list are not input, whatever the list holds. */
  function isList(expression: ts.Expression): boolean {
    let node = unwrap(expression);
    if (ts.isIdentifier(node)) {
      const declaration = origins.declarationOf(node);
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
        node = unwrap(declaration.initializer);
    }
    if (ts.isArrayLiteralExpression(node)) return true;
    return (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      /^(?:split|map|filter)$/.test(node.expression.name.text)
    );
  }

  /** What the names of the properties of `expression` hold, given `flows` for the whole of it. */
  function keyFlows(expression: ts.Expression, flows: Flow[]): Flow[] {
    if (isList(expression)) return [];
    // an object written out has the names written there; only a spread brings others
    const shape = shapes.get(unwrap(expression));
    if (shape) return shape.rest;
    const key = keyOf(expression);
    return (key === undefined ? undefined : state.get(key)) ?? flows;
  }

  /** `text.replace(pattern, by)` that leaves every character an attack is made of. */
  function onlyRewords(method: string, [pattern, by]: ts.Expression[]): boolean {
    if (!pattern || !by || localFunction(by)) return false;
    const written = unwrap(pattern);
    if (ts.isRegularExpressionLiteral(written)) return WORDS.test(written.text);
    return ts.isStringLiteralLike(written) && (method === "replace" || /^[A-Za-z0-9\s]*$/.test(written.text));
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
    const [head] = nodes;
    const elementCallback =
      method !== undefined &&
      (ELEMENT_CALLBACKS.has(method) || (SEARCH_CALLBACKS.has(method) && !!head && isFunction(head)));

    let walked: Frame | undefined;
    const args = nodes.map((argument, position) => {
      const value = unwrap(argument);
      if (!ts.isArrowFunction(value) && !ts.isFunctionExpression(value)) return evaluate(argument);
      if (!elementCallback) {
        walkFunction(value, subscribed ? [sourceFlow(node, { confidence: "high" })] : []);
        return [];
      }
      const seed =
        method === "reduce"
          ? [nodes[1] ? evaluate(nodes[1]) : [], receiver]
          : method === "sort"
            ? [receiver, receiver]
            : [receiver];
      const inner = walkFunction(value, seed, true);
      if (position === 0) walked = inner;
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

    const local = ts.isCallExpression(node) ? localFunction(callee) : localConstructor(callee);
    const summary = local && summarize(local);
    if (summary) {
      const result = applySummary(summary, local!, node, args, nodes);
      // an instance keeps whatever it was built from
      return ts.isNewExpression(node) ? degrade(union(...args), "low") : result;
    }
    // What a query or a request answers is not the text that was sent to it.
    if (sinkKey && context.callSinks.has(sinkKey)) return [];

    const everything = union(receiver, ...args);
    if (method && MUTATORS.has(method) && ts.isPropertyAccessExpression(callee)) {
      const key = keyOf(callee.expression);
      const added = union(...args);
      if (key !== undefined && added.length) assign(state, key, union(receiver, added));
    }
    const source = context.sources.sourceOf(node);
    if (source) return sourceFlow(node, source);
    if (origin && CONVERSIONS.has(origin)) return [];
    const escapes = origin ? context.sanitizers.get(origin) : undefined;
    if (escapes)
      return everything.map((flow) => ({ ...flow, cleared: new Set([...flow.cleared, ...escapes]) }));
    if (origin === "global:Object.keys" && nodes[0]) return keyFlows(nodes[0], args[0]!);
    if (origin && KNOWN_FUNCTIONS.has(origin)) return everything;
    const [callback] = nodes;
    if (elementCallback && callback) {
      if (method === "filter") return filtered(callback, receiver);
      // `reduce` hands each element to its second parameter, after what it has collected so far
      const given =
        method === "reduce"
          ? [args[1] ?? [], receiver]
          : method === "sort"
            ? [receiver, receiver]
            : [receiver];
      // a named callback still runs, and reaches its sinks, when nothing is done with its answer
      const answered = answerOf(callback, walked, receiver, given, node);
      if (method === "forEach") return [];
      if (method === "find" || method === "findLast") return filtered(callback, receiver);
      if (method === "sort") return receiver;
      if (SEARCH_CALLBACKS.has(method)) return [];
      // `then(ok, failed)` and `reduce(step, initial)` pass their other argument on
      return method === "map" || method === "flatMap" ? answered : union(answered, ...args.slice(1));
    }
    const [first] = nodes;
    // encoded, the text can no longer carry an attack as it stands
    if (method === "toString" && first && ts.isStringLiteralLike(first) && ENCODINGS.test(first.text))
      return degrade(everything, "low");
    if (method && KNOWN_METHODS.has(method)) return everything;
    if (method && RECEIVER_METHODS.has(method)) return union(receiver, degrade(union(...args), "low"));
    if (method === "padStart" || method === "padEnd")
      return union(receiver, args[1] ?? [], degrade(args[0] ?? [], "low"));
    if ((method === "replace" || method === "replaceAll") && onlyRewords(method, nodes))
      return union(receiver, args[1]!);
    return degrade(everything, "low");
  }

  function evaluate(expression: ts.Expression): Flow[] {
    const node = expression;
    if (ts.isIdentifier(node)) return read(node);
    if (ts.isPropertyAccessExpression(node)) {
      if (node.name.text === "length") {
        evaluate(node.expression); // a count carries no text
        return [];
      }
      if (keyOf(node) === undefined) {
        const base = evaluate(node.expression);
        return readPart(node.name.text, union(read(node), base));
      }
      return readPart(node.name.text, read(node));
    }
    if (ts.isElementAccessExpression(node)) {
      evaluate(node.argumentExpression);
      const flows = keyOf(node) === undefined ? union(read(node), evaluate(node.expression)) : read(node);
      return readPart(propertyName(node.argumentExpression) ?? "", flows);
    }
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
      return evaluate(node.expression);
    if (ts.isTypeAssertionExpression(node)) return evaluate(node.expression);
    if (ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isSpreadElement(node))
      return evaluate(node.expression);
    if (ts.isTemplateExpression(node))
      return union(...node.templateSpans.map((span) => evaluate(span.expression)));
    if (ts.isTaggedTemplateExpression(node)) {
      evaluate(node.tag);
      if (!ts.isTemplateExpression(node.template)) return [];
      const inside = evaluate(node.template);
      return origins.originOf(node.tag) === "global:String.raw" ? inside : degrade(inside, "low");
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (ASSIGNMENTS.has(operator)) {
        const right = evaluate(node.right);
        const value = operator === ts.SyntaxKind.EqualsToken ? right : union(evaluate(node.left), right);
        write(node.left, value, node, operator === ts.SyntaxKind.EqualsToken ? node.right : undefined);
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
      const shape: Shape = { rest: [], properties: new Map() };
      for (const property of node.properties) {
        let flows: Flow[] = [];
        if (ts.isPropertyAssignment(property)) flows = evaluate(property.initializer);
        else if (ts.isShorthandPropertyAssignment(property)) flows = read(property.name);
        else if (ts.isSpreadAssignment(property)) flows = evaluate(property.expression);
        else walkFunction(property);
        const name = ts.isSpreadAssignment(property) ? undefined : propertyName(property.name!);
        if (name === undefined) shape.rest = union(shape.rest, flows);
        else shape.properties.set(name, flows);
        // a spread or a computed key can replace anything written before it
        if (name === undefined)
          for (const [known, value] of shape.properties) shape.properties.set(known, union(value, flows));
      }
      shapes.set(node, shape);
      return union(shape.rest, ...shape.properties.values());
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

  function enter(kind: Target["kind"]): Target {
    const target: Target = { kind, labels, states: [], continues: [] };
    labels = [];
    exits.push(target);
    return target;
  }

  interface Loop {
    body: ts.Statement;
    condition?: ts.Expression | undefined;
    /** `do`: the condition is first asked after the body. */
    bodyFirst?: boolean;
    /** Binds what each pass of `for of` and `for in` is given. */
    bind?: () => void;
    after?: ts.Expression | undefined;
  }

  function loop({ body, condition, bodyFirst, bind: each, after }: Loop): boolean {
    const target = enter("loop");
    const endless = !condition || condition.kind === ts.SyntaxKind.TrueKeyword;
    /** Asks the condition here, and returns the state in which the loop goes on and the one it ends in. */
    const ask = () => {
      if (!condition) return { again: state, done: undefined };
      evaluate(condition);
      if (endless) return { again: state, done: undefined };
      const { whenTrue, whenFalse } = context.guardEffect(condition);
      const asked = state;
      state = new Map(asked);
      clear(whenFalse);
      const done = state;
      state = new Map(asked);
      clear(whenTrue);
      return { again: state, done };
    };
    // the state at the head of the loop, and the one in which the condition lets it end
    let head = state;
    let ended: State | undefined;
    for (let pass = 0; pass < MAX_LOOP_PASSES; pass++) {
      state = new Map(head);
      if (!bodyFirst) {
        const { again, done } = ask();
        ended = done;
        state = again;
      }
      each?.();
      const live = execute(body);
      const through = [live ? state : undefined, ...target.continues.splice(0)].filter(
        (s) => s !== undefined,
      );
      let next = head;
      if (through.length) {
        state = through.reduce(merge);
        if (after) evaluate(after);
        if (bodyFirst) {
          const { again, done } = ask();
          ended = done;
          state = again;
        }
        next = merge(head, state);
      }
      const stable = sameState(next, head);
      head = next;
      if (stable) break;
    }
    exits.pop();
    // the last pass may have moved the head on, so a `while` is asked once more
    if (!bodyFirst) {
      state = new Map(head);
      ended = ask().done;
    }
    // with no condition that can fail, nothing is proven by getting past the loop
    const settled = settle([endless ? head : ended, ...target.states]);
    if (!settled) state = head;
    return true;
  }

  function declare(list: ts.VariableDeclarationList): void {
    for (const declaration of list.declarations) {
      const { initializer, name } = declaration;
      if (!initializer) continue;
      bind(name, evaluate(initializer), initializer, declaration);
    }
  }

  function labelled(node: ts.LabeledStatement): boolean {
    const inner = node.statement;
    labels.push(node.label.text);
    if (ts.isIterationStatement(inner, false) || ts.isSwitchStatement(inner) || ts.isLabeledStatement(inner))
      return execute(inner);
    const target = enter("label");
    const live = execute(inner);
    exits.pop();
    return settle([live ? state : undefined, ...target.states]);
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
      const label = node.label?.text;
      const target = exits.findLast((candidate) => {
        if (ts.isContinueStatement(node) && candidate.kind !== "loop") return false;
        return label ? candidate.labels.includes(label) : candidate.kind !== "label";
      });
      (ts.isContinueStatement(node) ? target?.continues : target?.states)?.push(new Map(state));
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
      const collected = enter("switch").states;
      let fallthrough: State | undefined;
      for (const clause of node.caseBlock.clauses) {
        state = new Map(before);
        if (ts.isCaseClause(clause)) {
          evaluate(clause.expression);
          // a value that matched a written-out case is that text, not the attacker's
          const label = unwrap(clause.expression);
          const written = ts.isStringLiteralLike(label) || ts.isNumericLiteral(label);
          if (written && label.text !== "__proto__" && label.text !== "constructor")
            clear([{ target: node.expression, rules: "all" }]);
        }
        if (fallthrough) state = merge(fallthrough, state);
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
      const { statement: body, condition, incrementor: after } = node;
      return loop({ body, condition, after });
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      const source = evaluate(node.expression);
      const flows = ts.isForOfStatement(node) ? source : keyFlows(node.expression, source);
      const bindEach = () => {
        if (ts.isVariableDeclarationList(node.initializer))
          for (const declaration of node.initializer.declarations)
            bind(declaration.name, flows, undefined, node);
        else write(node.initializer, flows, node);
      };
      return loop({ body: node.statement, bind: bindEach });
    }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node))
      return loop({ body: node.statement, condition: node.expression, bodyFirst: ts.isDoStatement(node) });
    if (ts.isTryStatement(node)) {
      const before = state;
      // the handler can be reached from between any two statements of the block
      state = new Map(before);
      let reachable = before;
      let running = true;
      for (const statement of node.tryBlock.statements) {
        if (!running) break;
        running = execute(statement);
        reachable = merge(reachable, state);
      }
      const tried = running ? state : undefined;
      let caught: State | undefined;
      if (node.catchClause) caught = branch(node.catchClause.block, reachable);
      const live = settle([tried, caught]);
      if (!node.finallyBlock) return live;
      if (!live) state = before;
      return execute(node.finallyBlock) && live;
    }
    if (ts.isFunctionDeclaration(node)) walkFunction(node);
    else if (ts.isClassDeclaration(node)) walkClass(node);
    else if (ts.isLabeledStatement(node)) return labelled(node);
    else if (ts.isExportAssignment(node)) evaluate(node.expression);
    else if (ts.isModuleDeclaration(node) && node.body && ts.isModuleBlock(node.body))
      return execute(node.body);
    return true;
  }

  return {
    analyzeFile(file: ts.SourceFile): void {
      state = new Map();
      sourceFlows = new Map();
      exits = [];
      labels = [];
      frame = { returns: [], exits: [] };
      summarySinks = undefined;
      for (const statement of file.statements) execute(statement);
    },
  };
}
