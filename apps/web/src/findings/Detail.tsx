import type { Finding, PathStep } from "@sca/engine";
import { useState } from "react";
import { codeShown } from "./view.ts";

interface Props {
  finding: Finding;
  /** The file the sink is in, as it is now. */
  content: string | undefined;
  /** Fixed: the code at those lines is no longer the code that was reported. */
  resolved: boolean;
  /** The file changed since the finding was made. */
  stale: boolean;
  onStep(step: PathStep): void;
}

function Suppression({ finding }: { finding: Finding }) {
  const [reason, setReason] = useState("");
  const [copied, setCopied] = useState<boolean>();
  const comment = `// sca-ignore ${finding.ruleId}: ${reason.trim()}`;
  return (
    <section className="flex flex-col gap-1">
      <h3>Suppress</h3>
      <p className="text-(--dim)">Put this comment on the line above the sink.</p>
      <div className="flex gap-1">
        <input
          type="text"
          className="min-w-0 flex-1"
          aria-label="Reason"
          placeholder="Why is this safe?"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setCopied(undefined);
          }}
        />
        <button
          type="button"
          className="button"
          disabled={!reason.trim()}
          onClick={async () => {
            try {
              // absent outside a secure context, and may be refused
              await navigator.clipboard.writeText(comment);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copied" : "Copy comment"}
        </button>
      </div>
      {reason.trim() && <code className="break-all select-all">{comment}</code>}
      {copied === false && (
        <p role="alert" className="high m-0">
          Could not copy. Select the comment and copy it by hand.
        </p>
      )}
    </section>
  );
}

export function Detail({ finding, content, resolved, stale, onStep }: Props) {
  const { heading, code } = codeShown(finding, content, resolved, stale);
  const { explain } = finding;
  return (
    <article className="flex flex-col gap-4">
      <header>
        <p className={`severity ${finding.severity}`}>{finding.severity}</p>
        <p className="text-lg font-semibold">{finding.title}</p>
        <p className="text-xs text-(--dim)">
          {finding.confidence} confidence · CWE-{finding.cwe} · OWASP {finding.owasp ?? "not mapped"}
        </p>
        {finding.note && <p>{finding.note}</p>}
      </header>
      <section>
        <h3>Path</h3>
        <ol aria-label="Path">
          {finding.path.map((step, index) => (
            <li key={index}>
              <button type="button" className="row" onClick={() => onStep(step)}>
                <span className="text-xs text-(--dim)">
                  {step.file}:{step.line}
                </span>
                <code className="block">{step.text}</code>
              </button>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3>Why it is dangerous</h3>
        <p>{explain.why}</p>
      </section>
      <section>
        <h3>Example attack</h3>
        <p>{explain.attack}</p>
      </section>
      <section>
        <h3>How to fix it</h3>
        <p>{explain.fix}</p>
      </section>
      <section className="grid gap-2 xl:grid-cols-2">
        <div>
          <h3>{heading}</h3>
          <pre>{code}</pre>
        </div>
        <div>
          <h3>Secure version</h3>
          <pre>{explain.secureExample}</pre>
        </div>
      </section>
      <Suppression finding={finding} />
    </article>
  );
}
