import ts from "typescript";
import type { Rule, SinkContext, SinkSpec } from "./types.ts";

const command = (callee: string, args: number[], when?: SinkSpec["when"]): SinkSpec => ({
  kind: "call",
  callee,
  args,
  cwe: 78,
  severity: "critical",
  ...(when ? { when } : {}),
});

/** An options object that turns the shell on. */
const usesShell = (context: SinkContext) =>
  context.arguments.some(
    (argument) =>
      ts.isObjectLiteralExpression(argument) &&
      argument.properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          property.name.getText() === "shell" &&
          (property.initializer.kind === ts.SyntaxKind.TrueKeyword ||
            ts.isStringLiteralLike(property.initializer)),
      ),
  );

const SHELL = /(?:^|[/\\])(?:(?:ba|z|da)?sh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh)$/i;
/** The option after which a shell reads its argument as a script. */
const SCRIPT_FLAG = /^(?:-[a-z]*c|\/[ck]|-command)$/i;

/** `spawn("sh", ["-c", script])`: the program started is itself a shell. */
const runsScript = ({ arguments: [program], value, isInput }: SinkContext) => {
  if (!program || !ts.isStringLiteralLike(program) || !SHELL.test(program.text)) return false;
  if (!ts.isArrayLiteralExpression(value)) return false;
  const flag = value.elements.findIndex(
    (element) => ts.isStringLiteralLike(element) && SCRIPT_FLAG.test(element.text),
  );
  return flag >= 0 && value.elements.slice(flag + 1).some(isInput);
};

const runsInShell = (context: SinkContext) => usesShell(context) || runsScript(context);

export const commandInjection: Rule = {
  id: "command-injection",
  title: "OS Command Injection",
  owasp: "A05:2025 Injection",
  detect: {
    kind: "taint",
    sinks: [
      command("child_process:exec", [0]),
      command("child_process:execSync", [0]),
      ...["spawn", "spawnSync", "execFile", "execFileSync"].map((name) =>
        command(`child_process:${name}`, [0, 1], runsInShell),
      ),
    ],
    sanitizers: [],
  },
  explain: {
    why: "The command line is run by a shell, so characters such as ; | & and $( ) in the input start further commands on the server.",
    attack:
      "Sending 127.0.0.1; cat /etc/passwd as a host name runs the second command with the server's permissions.",
    fix: "Do not use a shell. Call execFile or spawn with the program name and an array of arguments, and check the input against an allowlist.",
    secureExample: 'execFile("ping", ["-c", "1", host], callback);',
  },
};
