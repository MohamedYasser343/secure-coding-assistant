import ts from "typescript";
import { unwrap } from "../project/origin.ts";
import type { PatternContext, PatternMatch, Rule } from "./types.ts";

const WEAK_CIPHER = /^(?:des|rc4|rc2|bf)\b|-ecb$/i;
/** Fast hashes: fine for files, far too fast to guess against for passwords. */
const WEAK_HASH = /^(?:md5|sha-?(?:1|224|256|384|512))$/i;
const PASSWORD = /passw(?:or)?d|passwd|pwd/i;
const SECURITY_NAME = /token|secret|password|session|otp|nonce/i;

const weak = (node: ts.Node, cwe: number): PatternMatch[] => [
  { node, cwe, severity: "medium", confidence: "high" },
];

/** The algorithm named in the `createHash` call that `expression` was built from. */
function hashAlgorithm(expression: ts.Expression, context: PatternContext, depth = 0): string | undefined {
  const node = unwrap(expression);
  if (depth > 6) return undefined;
  if (ts.isCallExpression(node)) {
    if (context.origins.originOf(node.expression) === "crypto:createHash") {
      const [name] = node.arguments;
      return name && ts.isStringLiteralLike(name) ? name.text : undefined;
    }
    return hashAlgorithm(node.expression, context, depth + 1);
  }
  if (ts.isPropertyAccessExpression(node)) return hashAlgorithm(node.expression, context, depth + 1);
  if (ts.isIdentifier(node)) {
    const declaration = context.origins.declarationOf(node);
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return hashAlgorithm(declaration.initializer, context, depth + 1);
  }
  return undefined;
}

/** What the value computed at `node` is going to be called. */
function destination(node: ts.Node): string {
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) return parent.name.getText();
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
      return parent.left.getText();
    if (ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent))
      return parent.name?.getText() ?? "";
  }
  return "";
}

function match(node: ts.Node, context: PatternContext): PatternMatch[] {
  if (!ts.isCallExpression(node)) return [];
  const callee = context.origins.originOf(node.expression);
  const [first] = node.arguments;
  if (callee === "crypto:createCipheriv" || callee === "crypto:createCipher")
    return first && ts.isStringLiteralLike(first) && WEAK_CIPHER.test(first.text) ? weak(node, 327) : [];
  if (callee === "crypto:createHash.update")
    return first &&
      PASSWORD.test(first.getText()) &&
      WEAK_HASH.test(hashAlgorithm(node.expression, context) ?? "")
      ? weak(node, 916)
      : [];
  if (callee === "md5:default") return first && PASSWORD.test(first.getText()) ? weak(node, 916) : [];
  if (callee === "global:Math.random") return SECURITY_NAME.test(destination(node)) ? weak(node, 338) : [];
  return [];
}

export const weakCrypto: Rule = {
  id: "weak-crypto",
  title: "Weak Cryptography",
  owasp: "A04:2025 Cryptographic Failures",
  detect: { kind: "pattern", match },
  explain: {
    why: "The algorithm or random generator was not built to resist an attacker: it can be broken, guessed or computed in bulk.",
    attack:
      "Leaked MD5 password hashes are reversed with lookup tables, and Math.random values can be predicted from earlier ones.",
    fix: "Use AES-GCM for encryption, scrypt or bcrypt for passwords, and crypto.randomBytes or randomUUID for anything secret.",
    secureExample: 'const token = randomBytes(32).toString("hex");',
  },
};
