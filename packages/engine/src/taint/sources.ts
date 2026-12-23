import ts from "typescript";
import type { Origins } from "../project/origin.ts";
import { unwrap } from "../project/origin.ts";
import type { Project } from "../project/virtual.ts";
import type { Confidence } from "../types.ts";

const ROUTE = /^express:(?:Router\.)?(?:route\.)?(?:get|post|put|patch|delete|use|all)$/;
const REQUEST_PARTS = new Set(["body", "query", "params", "headers", "cookies"]);
// The page's own origin, host and protocol are not chosen by an attacker.
const GLOBALS =
  /^global:(?:(?:document\.)?location(?!\.(?:origin|host|hostname|protocol|port)(?:\.|$))(?:\.|$)|(?:document\.(?:URL|cookie|documentURI|referrer)|process\.argv)(?:\.|$))/;
const ANGULAR =
  /^@angular\/router:ActivatedRoute\.(?:snapshot\.)?(?:queryParams|params|queryParamMap|paramMap|fragment)(?:\.|$)/;
const RESPONSE_CHAIN = new Set(["status", "type", "set", "header", "contentType", "cookie"]);
const BROWSER = /^global:(?:addEventListener|document\.addEventListener)$/;

export interface Source {
  confidence: Confidence;
}

export function createSources(project: Project, origins: Origins) {
  const handlers = new Set<ts.Node>();
  const messageListeners = new Set<ts.Node>();

  const functionOf = (expression: ts.Expression) => {
    const value = origins.callableOf(expression);
    return value?.kind === "node" && ts.isFunctionLike(value.node) ? value.node : undefined;
  };

  /** `window.onmessage = handler` listens just as `addEventListener("message", handler)` does. */
  const assignsListener = (node: ts.BinaryExpression) =>
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    /^global:(?:(?:self|document)\.)?onmessage$/.test(origins.originOf(node.left) ?? "");

  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && assignsListener(node)) {
      const found = functionOf(node.right);
      if (found) messageListeners.add(found);
    } else if (ts.isCallExpression(node)) {
      const callee = origins.originOf(node.expression);
      if (callee && ROUTE.test(callee)) {
        for (const argument of node.arguments.flatMap((a) =>
          ts.isArrayLiteralExpression(a) ? [...a.elements] : [a],
        )) {
          const handler = functionOf(argument);
          if (handler) handlers.add(handler);
        }
      } else if (callee && BROWSER.test(callee)) {
        const [event, listener] = node.arguments;
        if (event && ts.isStringLiteralLike(event) && event.text === "message" && listener) {
          const found = functionOf(listener);
          if (found) messageListeners.add(found);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const source of project.sources) {
    // a file too deeply nested to walk is reported by the analysis itself
    try {
      visit(source);
    } catch {}
  }

  /** How sure we are that `parameter` receives an HTTP request. */
  function requestConfidence(parameter: ts.ParameterDeclaration): Confidence | undefined {
    const fn = parameter.parent;
    // error handlers take (error, request, response, next)
    const position = fn.parameters.length === 4 ? 1 : 0;
    if (handlers.has(fn) && fn.parameters.indexOf(parameter) === position) return "high";
    if (isExpressType(parameter, "Request")) return "high";
    if (ts.isIdentifier(parameter.name) && /^(req|request)$/.test(parameter.name.text)) return "medium";
    return undefined;
  }

  function isExpressType(parameter: ts.ParameterDeclaration, name: string): boolean {
    const type = parameter.type;
    if (!type || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return false;
    const value = origins.resolveValue(type.typeName);
    return value?.kind === "external" && value.module === "express" && value.chain.at(-1) === name;
  }

  /** How sure we are that `expression` is the response, looking through `res.status(400)` and the like. */
  function responseConfidence(expression: ts.Expression): Confidence | undefined {
    let node = unwrap(expression);
    while (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      RESPONSE_CHAIN.has(node.expression.name.text)
    )
      node = unwrap(node.expression.expression);
    if (!ts.isIdentifier(node)) return undefined;
    const declaration = origins.declarationOf(node);
    if (!declaration || !ts.isParameter(declaration)) return undefined;
    const fn = declaration.parent;
    const position = fn.parameters.length === 4 ? 2 : 1;
    if (handlers.has(fn) && fn.parameters.indexOf(declaration) === position) return "high";
    if (isExpressType(declaration, "Response")) return "high";
    if (ts.isIdentifier(declaration.name) && /^(res|response)$/.test(declaration.name.text)) return "medium";
    return undefined;
  }

  /** The source an expression reads from, if it is one. */
  function sourceOf(expression: ts.Expression): Source | undefined {
    const origin = origins.originOf(expression);
    if (origin?.startsWith("global:")) return GLOBALS.test(origin) ? { confidence: "high" } : undefined;
    if (origin && ANGULAR.test(origin)) return { confidence: "high" };

    const parts: string[] = [];
    let node = unwrap(expression);
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      parts.unshift(ts.isPropertyAccessExpression(node) ? node.name.text : node.argumentExpression.getText());
      node = unwrap(node.expression);
    }
    if (!ts.isIdentifier(node)) return undefined;
    const declaration = origins.declarationOf(node);
    if (!declaration) return undefined;

    if (ts.isParameter(declaration)) {
      if (messageListeners.has(declaration.parent) && parts[0] === "data") return { confidence: "high" };
      const confidence = REQUEST_PARTS.has(parts[0] ?? "") ? requestConfidence(declaration) : undefined;
      return confidence && { confidence };
    }
    // ({ body }, res) => ...
    if (ts.isBindingElement(declaration) && ts.isParameter(declaration.parent.parent)) {
      const key = (declaration.propertyName ?? declaration.name).getText();
      const confidence = REQUEST_PARTS.has(key) ? requestConfidence(declaration.parent.parent) : undefined;
      return confidence && { confidence };
    }
    return undefined;
  }

  return { sourceOf, responseConfidence };
}
