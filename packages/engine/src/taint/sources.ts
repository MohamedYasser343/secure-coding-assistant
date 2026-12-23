import ts from "typescript";
import type { Origins } from "../project/origin.ts";
import { unwrap } from "../project/origin.ts";
import type { Project } from "../project/virtual.ts";
import type { Confidence } from "../types.ts";

const ROUTE = /^express:(?:Router\.)?(?:route\.)?(?:get|post|put|patch|delete|use|all)$/;
const REQUEST_PARTS = new Set(["body", "query", "params", "headers", "cookies"]);
const GLOBALS =
  /^global:(?:location(?:\.|$)|document\.(?:URL|cookie|location|documentURI|referrer)(?:\.|$)|process\.argv(?:\.|$))/;
const BROWSER = /^global:(?:addEventListener|document\.addEventListener)$/;

export interface Source {
  confidence: Confidence;
}

export function createSources(project: Project, origins: Origins) {
  const handlers = new Set<ts.Node>();
  const messageListeners = new Set<ts.Node>();

  const functionOf = (expression: ts.Expression) => {
    const value = origins.resolveValue(expression);
    return value?.kind === "node" && ts.isFunctionLike(value.node) ? value.node : undefined;
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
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
  for (const source of project.sources) visit(source);

  /** How sure we are that `parameter` receives an HTTP request. */
  function requestConfidence(parameter: ts.ParameterDeclaration): Confidence | undefined {
    const fn = parameter.parent;
    if (handlers.has(fn) && fn.parameters.indexOf(parameter) === 0) return "high";
    const type = parameter.type;
    if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
      const value = origins.resolveValue(type.typeName);
      if (value?.kind === "external" && value.module === "express" && value.chain.at(-1) === "Request")
        return "high";
    }
    if (ts.isIdentifier(parameter.name) && /^(req|request)$/.test(parameter.name.text)) return "medium";
    return undefined;
  }

  /** The source an expression reads from, if it is one. */
  return function sourceOf(expression: ts.Expression): Source | undefined {
    const origin = origins.originOf(expression);
    if (origin?.startsWith("global:")) return GLOBALS.test(origin) ? { confidence: "high" } : undefined;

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
  };
}
