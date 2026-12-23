import ts from "typescript";
import { unwrap } from "../project/origin.ts";
import type { PatternContext, PatternMatch, Rule } from "./types.ts";

const KNOWN_FORMATS = [
  /AKIA[0-9A-Z]{16}/,
  /gh[pousr]_[A-Za-z0-9]{36,}/,
  /sk_live_[A-Za-z0-9]{16,}/,
  /-----BEGIN (?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED) )?PRIVATE KEY-----[\s\S]{40,}/,
];
const SECRET_NAME = /password|passwd|secret|token|api[_-]?key/i;
/** Names that describe a secret without holding one. */
const ABOUT_A_SECRET =
  /(?:field|name|url|uri|path|header|type|label|message|error|param|regex|pattern|endpoint)$/i;
const PLACEHOLDER =
  /^(?:change[-_]?me|password|secret|example|test|dummy|x{3,}|\*+|your[-_].*|<.*>|\$\{.*\})$/i;
const TEST_FILE = /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const MIN_LENGTH = 8;

export const mask = (secret: string) => `${secret.slice(0, 4)}****`;

const literalText = (node: ts.Node) => (ts.isStringLiteralLike(node) ? node.text : undefined);

/** The name a literal is stored under, looking through `process.env.X || "..."`. */
function storedAs(node: ts.Node): string | undefined {
  let value = node;
  while (
    ts.isBinaryExpression(value.parent) &&
    (value.parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      value.parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) &&
    value.parent.right === value
  )
    value = value.parent;
  const parent = value.parent;
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent)) &&
    parent.initializer === value
  )
    return parent.name.getText().replace(/["']/g, "");
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === value
  ) {
    const left = parent.left;
    if (ts.isIdentifier(left)) return left.text;
    if (ts.isPropertyAccessExpression(left)) return left.name.text;
  }
  return undefined;
}

function looksLikeValue(text: string): boolean {
  if (text.length < MIN_LENGTH || /\s/.test(text) || PLACEHOLDER.test(text)) return false;
  // addresses, routes, and single words such as "accessToken" or a translated label
  if (/^(?:https?:\/\/|\.{0,2}\/)/i.test(text) || /^\p{L}+$/u.test(text)) return false;
  // "auth_token" and "jwt.secret" are keys under which a secret is kept
  return !(/^[a-z]+(?:[_.:-][a-z]+)+$/i.test(text) && SECRET_NAME.test(text));
}

/** The argument of a library call that takes a signing key. */
function keyArgument(node: ts.Node, context: PatternContext): ts.Expression | undefined {
  if (!ts.isCallExpression(node)) return undefined;
  const callee = context.origins.originOf(node.expression);
  if (callee === "jsonwebtoken:sign" || callee === "jsonwebtoken:verify") return node.arguments[1];
  if (callee !== "express-session:default") return undefined;
  const options = node.arguments[0];
  if (!options || !ts.isObjectLiteralExpression(options)) return undefined;
  const secret = options.properties.find(
    (property) => ts.isPropertyAssignment(property) && property.name.getText() === "secret",
  ) as ts.PropertyAssignment | undefined;
  return secret?.initializer;
}

function match(node: ts.Node, context: PatternContext): PatternMatch[] {
  const found = (at: ts.Node, secret: string, confidence: PatternMatch["confidence"]): PatternMatch[] => [
    {
      node: at,
      cwe: 798,
      severity: "high",
      confidence,
      secrets: [secret, at.getText().slice(1, -1)],
    },
  ];

  const key = keyArgument(node, context);
  if (key) {
    let value = unwrap(key);
    if (ts.isIdentifier(value)) {
      const declaration = context.origins.declarationOf(value);
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
        value = unwrap(declaration.initializer);
    }
    const text = literalText(value);
    // as a signing key even "secret" is one, and the worst one
    return text ? found(value, text, "high") : [];
  }

  const text = literalText(node);
  if (text === undefined) return [];
  if (KNOWN_FORMATS.some((format) => format.test(text))) return found(node, text, "high");
  const name = storedAs(node);
  if (!name || !SECRET_NAME.test(name) || ABOUT_A_SECRET.test(name)) return [];
  if (TEST_FILE.test(node.getSourceFile().fileName.slice(1)) || !looksLikeValue(text)) return [];
  return found(node, text, "medium");
}

export const hardcodedSecret: Rule = {
  id: "hardcoded-secret",
  title: "Hardcoded Secret",
  owasp: "A07:2025 Authentication Failures",
  detect: { kind: "pattern", match },
  explain: {
    why: "A secret written in the code is copied to every clone, build and backup, and stays in history after it is deleted.",
    attack:
      "Anyone who can read the repository or the shipped bundle signs their own login tokens or calls the service as you.",
    fix: "Read the secret from the environment or a secret manager, and replace the one that was committed.",
    secureExample: "const key = process.env.JWT_SECRET;",
  },
};
