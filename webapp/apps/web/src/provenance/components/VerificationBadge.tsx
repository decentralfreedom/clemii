import type { ReactNode } from "react";
import { ProofIcon, type ProofIconKind } from "./ProofIcon";

export type VerificationTone = "valid" | "warning" | "invalid" | "neutral";

/**
 * The verdict: one seal, one heading, one sentence. Its colour and symbol carry the state on
 * their own (green tick, red cross, amber clock, grey link), so the outcome reads at a glance
 * and never depends on colour alone. Only `valid` is ever green.
 */
export function VerificationBadge({
  tone,
  icon,
  title,
  detail,
  busy = false,
  children,
}: {
  tone: VerificationTone;
  icon: ProofIconKind;
  title: string;
  detail: ReactNode;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="proof-verification" data-tone={tone} data-busy={busy || undefined} role="status" aria-live="polite">
      <span className="proof-seal" aria-hidden="true">
        {busy && <span className="proof-seal-spinner" />}
        <ProofIcon kind={icon} />
      </span>
      <div className="proof-verdict-copy">
        <h1>{title}</h1>
        <p>{detail}</p>
        {children}
      </div>
    </div>
  );
}
