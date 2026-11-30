import { diffChars } from "diff";
import { useId, useMemo, useState } from "react";
import { m } from "../../paraglide/messages";
import { ProofIcon } from "./ProofIcon";

type Comparison =
  | { kind: "empty" }
  | { kind: "exact" }
  | { kind: "formatting" }
  | { kind: "changed"; parts: ReturnType<typeof diffChars> };

export function MessageComparison({ signedText }: { signedText: string }) {
  const [receivedText, setReceivedText] = useState("");
  const comparison = useMemo(
    () => compareMessages(signedText, receivedText),
    [signedText, receivedText],
  );
  const intro = useId();

  return (
    <details className="proof-comparison">
      <summary>{m.proof_compare_summary()}<span className="proof-chevron" aria-hidden="true"><ProofIcon kind="arrow-down" /></span></summary>
      <p className="proof-section-intro" id={intro}><ProofIcon kind="lock" />{m.proof_compare_intro()}</p>
      <label className="proof-comparison-label">
        {m.proof_compare_label()}
        <textarea
          className="proof-comparison-input"
          value={receivedText}
          maxLength={20_000}
          aria-describedby={intro}
          onChange={(event) => setReceivedText(event.target.value)}
          placeholder={m.proof_compare_placeholder()}
        />
      </label>
      <div aria-live="polite"><ComparisonResult comparison={comparison} /></div>
    </details>
  );
}

function ComparisonResult({ comparison }: { comparison: Comparison }) {
  if (comparison.kind === "empty") return null;
  if (comparison.kind === "exact") {
    return <p className="proof-comparison-result" data-result="exact"><ProofIcon kind="check" /><span>{m.proof_compare_exact()}</span></p>;
  }
  if (comparison.kind === "formatting") {
    return <p className="proof-comparison-result" data-result="formatting"><ProofIcon kind="info" /><span>{m.proof_compare_formatting()}</span></p>;
  }
  return (
    <div className="proof-comparison-result" data-result="changed">
      <p className="proof-comparison-result-title"><ProofIcon kind="cross" /><span>{m.proof_compare_changed()}</span></p>
      <p className="proof-comparison-diff">
        {comparison.parts.map((part, index) => (
          <span
            key={`${index}-${part.value.slice(0, 8)}`}
            className={part.added ? "proof-received-added" : part.removed ? "proof-received-removed" : undefined}
          >
            {part.value}
          </span>
        ))}
      </p>
      <p className="proof-comparison-legend">{m.proof_compare_legend()}</p>
    </div>
  );
}

function compareMessages(signed: string, received: string): Comparison {
  if (!received) return { kind: "empty" };
  const normalizedSigned = normalizeLineEndings(signed);
  const normalizedReceived = normalizeLineEndings(received);
  if (normalizedSigned === normalizedReceived) return { kind: "exact" };
  if (normalizeFormatting(normalizedSigned) === normalizeFormatting(normalizedReceived)) {
    return { kind: "formatting" };
  }
  return { kind: "changed", parts: diffChars(normalizedSigned, normalizedReceived) };
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/g, "\n").trim();
}

function normalizeFormatting(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
