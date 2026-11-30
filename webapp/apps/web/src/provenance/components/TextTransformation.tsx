import { diffWordsWithSpace } from "diff";
import { m } from "../../paraglide/messages";
import type { ProofManifest } from "../schema";
import { ProofIcon } from "./ProofIcon";

export function TextTransformation({ manifest }: { manifest: ProofManifest }) {
  const sourceText = manifest.transcription?.rawText ?? manifest.sourceText;
  if (!sourceText) return null;
  const parts = diffWordsWithSpace(sourceText, manifest.finalText);
  const changed = sourceText !== manifest.finalText;
  const usedLocalAI = manifest.transformations.some((item) => item.kind === "local_ai");
  const manuallyEdited = manifest.transformations.some((item) => item.kind === "manual_hush_edit");
  const finalLabel = usedLocalAI && manuallyEdited
    ? m.proof_final_signed()
    : usedLocalAI
      ? m.proof_final_ai()
      : manuallyEdited
        ? m.proof_final_edited()
        : m.proof_final_signed();
  const voice = manifest.capture.source === "microphone";
  const sourceLabel = voice
    ? m.proof_source_label_voice()
    : manifest.capture.source === "keyboard"
      ? m.proof_source_label_keyboard()
      : m.proof_source_label_history();
  return (
    <details className="proof-transformation" open>
      <summary>
        {voice ? m.proof_wording_summary_voice() : m.proof_wording_summary_text()}
        <span className="proof-chevron" aria-hidden="true"><ProofIcon kind="arrow-down" /></span>
      </summary>
      <div className="proof-wording-content">
        <div className="proof-wording-step" data-step="source">
          <p className="proof-wording-label">{sourceLabel}</p>
          <p className="proof-original-text">{sourceText}</p>
        </div>
        {changed ? (
          <div className="proof-wording-step" data-step="final">
            <p className="proof-wording-label">{finalLabel}</p>
            <p className="proof-text-diff">
              {parts.map((part, index) => (
                <span
                  key={`${index}-${part.value.slice(0, 8)}`}
                  className={part.added ? "proof-word-added" : part.removed ? "proof-word-removed" : undefined}
                >
                  {part.value}
                </span>
              ))}
            </p>
            <p className="proof-diff-legend"><span className="proof-word-added">{m.proof_diff_added()}</span><span className="proof-word-removed">{m.proof_diff_removed()}</span></p>
          </div>
        ) : (
          <p className="proof-unchanged"><ProofIcon kind="check" />{m.proof_unchanged()}</p>
        )}
      </div>
    </details>
  );
}
