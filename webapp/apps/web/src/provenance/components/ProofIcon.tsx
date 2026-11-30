export type ProofIconKind =
  | "voice" | "text" | "cleanup" | "ai" | "manual" | "revision" | "signature" | "lock"
  | "check" | "cross" | "clock" | "revoked" | "link" | "info" | "person" | "search" | "cloud-off"
  | "arrow-down" | "arrow-right" | "retry";

/** Shared symbols for the kinds of evidence in a signed record and the states of a proof. */
export function ProofIcon({ kind }: { kind: ProofIconKind }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {kind === "voice" && <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M6 10v2a6 6 0 0 0 12 0v-2M12 18v3M9 21h6" /></>}
      {kind === "text" && <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 9h.01M12 9h.01M17 9h.01M7 12h.01M12 12h.01M17 12h.01M8 15h8" /></>}
      {kind === "cleanup" && <><path d="m4 15 7-7 5 5-7 7H6l-2-2zM13 6l2-2 5 5-2 2M13 20h7M4 4v4M2 6h4" /></>}
      {kind === "ai" && <><path d="m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7zM20 2v4M18 4h4" /></>}
      {kind === "manual" && <><path d="m4 16 11-11a2.1 2.1 0 0 1 3 3L7 19l-4 1zM13 7l3 3M12 20h8" /></>}
      {kind === "revision" && <><path d="M5 9a8 8 0 1 1-1 8M5 4v5h5M12 8v5l3 2" /></>}
      {kind === "signature" && <><path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6z" /><path d="m8 12 3 3 5-6" /></>}
      {kind === "lock" && <><rect x="5" y="10" width="14" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>}
      {kind === "check" && <path d="m5 12.5 4.5 4.5L19 7.5" />}
      {kind === "cross" && <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />}
      {kind === "clock" && <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>}
      {kind === "revoked" && <><circle cx="12" cy="12" r="9" /><path d="m5.7 5.7 12.6 12.6" /></>}
      {kind === "link" && <><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>}
      {kind === "info" && <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6v.01" /></>}
      {kind === "person" && <><circle cx="12" cy="8.5" r="3.6" /><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6" /></>}
      {kind === "search" && <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>}
      {kind === "cloud-off" && <><path d="M7.5 18.5H17a4 4 0 0 0 1.2-7.8 6 6 0 0 0-10.7-2.3A4.6 4.6 0 0 0 7.5 18.5Z" /><path d="m4 4 16 16" /></>}
      {kind === "arrow-down" && <path d="M12 5v14m-6-6 6 6 6-6" />}
      {kind === "arrow-right" && <path d="M5 12h14m-6-6 6 6-6 6" />}
      {kind === "retry" && <><path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5" /><path d="M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5" /></>}
    </svg>
  );
}
