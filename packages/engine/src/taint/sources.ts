import ts from "typescript";
import type { Origins } from "../project/origin.ts";
import { propertyName, unwrap } from "../project/origin.ts";
import type { Project } from "../project/virtual.ts";
import type { Confidence } from "../types.ts";

const ROUTE = /^express:(?:Router\.)?(?:route\.)?(?:get|post|put|patch|delete|use|all)$/;
const REQUEST_PARTS = new Set([
  "body",
  "query",
  "params",
  "headers",
  "cookies",
  "url",
  "originalUrl",
  "path",
  "file",
  "files",
]);
const REQUEST_READERS = new Set(["get", "header", "param"]);
/** What the upload library decides about a file, as opposed to what the client sent. */
export const SERVER_CHOSEN = new Set(["path", "destination", "filename", "size"]);
export const CLIENT_CHOSEN = new Set([
  "originalname",
  "name",
  "mimetype",
  "buffer",
  "data",
  "fieldname",
  "encoding",
]);
// The page's own origin, host and protocol are not chosen by an attacker.
const GLOBALS =
  /^global:(?:(?:document\.)?location(?!\.(?:origin|host|hostname|protocol|port)(?:\.|$))(?:\.|$)|(?:document\.(?:URL|cookie|documentURI|referrer)|process\.argv)(?:\.|$))/;
const ANGULAR =
  /^@angular\/router:ActivatedRoute\.(?:snapshot\.)?(?:queryParams|params|queryParamMap|paramMap|fragment)(?:\.|$)/;
const RESPONSE_CHAIN = new Set(["status", "type", "set", "header", "contentType", "cookie"]);
const BROWSER = /^global:(?:addEventListener|document\.addEventListener)$/;

export interface Source {
  confidence: Confidence;
  /** An uploaded file, parts of which the server chose. */
  upload?: true;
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

  /** `request.<parts>`, when the input chose what is read there. */
  function requestPart(request: ts.ParameterDeclaration, parts: string[]): Source | undefined {
    const [part = ""] = parts;
    const confidence = REQUEST_PARTS.has(part) ? requestConfidence(request) : undefined;
    if (!confidence) return undefined;
    if (part !== "file" && part !== "files") return { confidence };
    const leaf = parts.length > 1 ? parts.at(-1)! : "";
    if (SERVER_CHOSEN.has(leaf)) return undefined;
    return CLIENT_CHOSEN.has(leaf) ? { confidence } : { confidence, upload: true };
  }

  /** The source an expression reads from, if it is one. */
  function sourceOf(expression: ts.Expression): Source | undefined {
    const origin = origins.originOf(expression);
    if (origin?.startsWith("global:")) return GLOBALS.test(origin) ? { confidence: "high" } : undefined;
    if (origin && ANGULAR.test(origin)) return { confidence: "high" };

    const parts: string[] = [];
    let node = unwrap(expression);
    // req.get("referer")
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      if (!ts.isPropertyAccessExpression(callee) || !REQUEST_READERS.has(callee.name.text)) return undefined;
      const receiver = unwrap(callee.expression);
      const request = ts.isIdentifier(receiver) ? origins.declarationOf(receiver) : undefined;
      const confidence = request && ts.isParameter(request) ? requestConfidence(request) : undefined;
      return confidence && { confidence };
    }
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const name = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
      // an unknown key still counts as a step: `req[x].y`
      parts.unshift(propertyName(name) ?? "");
      node = unwrap(node.expression);
    }
    if (!ts.isIdentifier(node)) return undefined;
    const declaration = origins.declarationOf(node);
    if (!declaration) return undefined;

    if (ts.isParameter(declaration)) {
      if (messageListeners.has(declaration.parent) && parts[0] === "data") return { confidence: "high" };
      return requestPart(declaration, parts);
    }
    // ({ body }, res) => ...
    if (ts.isBindingElement(declaration) && ts.isParameter(declaration.parent.parent)) {
      const key = propertyName(declaration.propertyName ?? declaration.name) ?? "";
      return requestPart(declaration.parent.parent, [key, ...parts]);
    }
    return undefined;
  }

  return { sourceOf, responseConfidence };
}
