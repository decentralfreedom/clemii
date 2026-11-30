import type { SiteLanguage } from "../../../shared/site";
import { m } from "../../paraglide/messages";
import { formatDuration, formatEventTime } from "../language";
import type { ProofManifest } from "../schema";
import { ProofIcon, type ProofIconKind } from "./ProofIcon";

type HistoryStep = { kind: ProofIconKind; title: string; detail: string; timestamp?: string };

/** The signed chronology as a rail of events, oldest first, ending in the signature. */
export function OriginTimeline({ manifest, lang }: { manifest: ProofManifest; lang: SiteLanguage }) {
  const steps = historySteps(manifest, lang);
  return (
    <ol className="proof-timeline" aria-label={m.proof_history_label()}>
      {steps.map((step, index) => (
        <li key={`${index}-${step.kind}`} data-kind={step.kind}>
          <span className="proof-event-icon"><ProofIcon kind={step.kind} /></span>
          <div className="proof-event-content">
            <h3>{step.title}</h3>
            <p>{step.detail}</p>
            {step.timestamp && <time dateTime={step.timestamp} title={step.timestamp}>{formatEventTime(step.timestamp, lang)}</time>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function historySteps(manifest: ProofManifest, lang: SiteLanguage): HistoryStep[] {
  const duration = (milliseconds: number) => formatDuration(milliseconds, lang);
  const firstStep: HistoryStep = manifest.capture.source === "microphone"
    ? { kind: "voice", title: m.proof_event_voice_local_title(), detail: m.proof_event_voice_local_detail({ duration: duration(manifest.capture.durationMs!) }) }
    : manifest.capture.source === "keyboard"
      ? { kind: "text", title: m.proof_event_typed_title(), detail: m.proof_event_typed_detail() }
      : { kind: "revision", title: m.proof_event_reopened_title(), detail: m.proof_event_reopened_detail() };
  const legacySteps: HistoryStep[] = [
    firstStep,
    ...(manifest.revision ? [{ kind: "revision" as const, title: m.proof_event_prior_title(), detail: m.proof_event_prior_detail() }] : []),
    ...(manifest.voiceSegments ?? []).map((section, index): HistoryStep => ({
      kind: "voice", title: m.proof_event_section_title({ number: index + 1 }), timestamp: section.capturedAt,
      detail: m.proof_event_section_legacy_detail({ duration: duration(section.durationMs), model: section.modelDisplayName }),
    })),
    ...(manifest.transcription ? [{ kind: "text" as const, title: m.proof_event_transcribed_title(), detail: manifest.transcription.modelDisplayName }] : []),
    ...manifest.transformations.map(describeTransformation),
  ];
  const signedHistory = manifest.provenanceEvents?.map((event, index, events) =>
    describeEvent(event, events.slice(0, index), duration)) ?? legacySteps;
  return [...signedHistory, {
    kind: "signature", title: m.proof_event_signed_title(), timestamp: manifest.createdAt,
    detail: m.proof_event_signed_detail(),
  }];
}

function describeEvent(
  event: NonNullable<ProofManifest["provenanceEvents"]>[number],
  previousEvents: NonNullable<ProofManifest["provenanceEvents"]>,
  duration: (milliseconds: number) => string,
): HistoryStep {
  const timestamp = event.occurredAt;
  switch (event.kind) {
    case "message_started":
      return { kind: "text", title: m.proof_event_started_title(), detail: m.proof_event_started_detail(), timestamp };
    case "voice_capture":
      return { kind: "voice", title: m.proof_event_voice_title(), detail: m.proof_event_voice_detail({ duration: duration(event.durationMs), model: event.modelDisplayName }), timestamp };
    case "voice_section_added": {
      const number = previousEvents.filter(item => item.kind === "voice_section_added").length + 1;
      return { kind: "voice", title: m.proof_event_section_title({ number }), detail: m.proof_event_section_detail({ duration: duration(event.durationMs), model: event.modelDisplayName }), timestamp };
    }
    case "local_ai_refined":
      return { kind: "ai", title: m.proof_event_ai_title(), detail: [event.persona && m.proof_event_ai_persona({ persona: event.persona }), m.proof_event_ai_ran({ model: event.modelDisplayName ?? m.proof_event_ai_default_model() })].filter(Boolean).join(" "), timestamp };
    case "cleanup_applied":
      return { kind: "cleanup", title: m.proof_event_cleanup_title(), detail: m.proof_event_cleanup_detail(), timestamp };
    case "manual_edit":
      return { kind: "manual", title: m.proof_event_manual_title(), detail: m.proof_event_manual_detail(), timestamp };
    case "revision_created":
      return { kind: "revision", title: m.proof_event_revision_title(), detail: m.proof_event_revision_detail(), timestamp };
  }
}

function describeTransformation(transformation: ProofManifest["transformations"][number]): HistoryStep {
  switch (transformation.kind) {
    case "cleanup":
      return { kind: "cleanup", title: m.proof_event_cleanup_title(), detail: m.proof_event_cleanup_detail() };
    case "local_ai":
      return { kind: "ai", title: m.proof_event_ai_title(), detail: [transformation.persona, transformation.provider, transformation.model].filter(Boolean).join(" · ") || m.proof_event_ai_fallback() };
    case "manual_hush_edit":
      return { kind: "manual", title: m.proof_event_manual_title(), detail: m.proof_event_manual_legacy_detail() };
  }
}
