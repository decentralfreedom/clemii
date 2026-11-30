import { useEffect, useState } from "react";
import { m } from "../../paraglide/messages";
import { decodeBase64 } from "../crypto";
import type { ProofManifest } from "../schema";
import { ProofIcon } from "./ProofIcon";

export function AudioCapture({
  audio,
}: {
  audio: NonNullable<ProofManifest["capture"]["audio"]>;
}) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    const bytes = decodeBase64(audio.base64);
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: audio.mimeType }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [audio.base64, audio.mimeType]);

  return (
    <div className="proof-audio">
      <div className="proof-audio-head">
        <span className="proof-audio-icon" aria-hidden="true"><ProofIcon kind="voice" /></span>
        <div>
          <p className="proof-audio-title">{m.proof_audio_title()}</p>
          <p className="proof-audio-meta">{m.proof_audio_meta({ duration: formatClock(audio.durationMs) })}</p>
        </div>
      </div>
      {url ? (
        <audio controls preload="metadata" src={url}>
          {m.proof_audio_unsupported()}
        </audio>
      ) : null}
    </div>
  );
}

function formatClock(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
