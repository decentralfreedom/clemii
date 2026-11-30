import type { SiteLanguage } from "../../../shared/site";
import { m } from "../../paraglide/messages";
import type { VerifiedProof } from "../crypto";
import { formatDateTime } from "../language";
import { ProofIcon } from "./ProofIcon";

export function TechnicalDetails({ proof, lang }: { proof: VerifiedProof; lang: SiteLanguage }) {
  const { receipt } = proof.metadata;
  const revision = proof.manifest.revision;
  return (
    <details className="proof-technical">
      <summary>
        {m.proof_technical()}
        <span className="proof-chevron" aria-hidden="true"><ProofIcon kind="arrow-down" /></span>
      </summary>
      <dl className="proof-technical-list">
        <Detail label={m.proof_tech_id()} value={receipt.proofId} mono />
        <Detail label={m.proof_tech_assurance()} value={m.proof_tech_level({ level: receipt.assuranceLevel })} />
        <Detail label={m.proof_tech_signer()} value={receipt.keyId} mono />
        <Detail label={m.proof_tech_signature()} value="ECDSA P-256 / SHA-256" />
        <Detail label={m.proof_tech_commitment()} value={receipt.commitment} mono />
        <Detail label={m.proof_tech_digest()} value={receipt.ciphertextSha256} mono />
        <Detail label={m.proof_tech_created()} value={formatDateTime(receipt.createdAt, lang)} />
        <Detail label={m.proof_tech_expires()} value={formatDateTime(receipt.expiresAt, lang)} />
        {revision ? <Detail label={m.proof_tech_previous()} value={revision.parentProofId} mono /> : null}
        {revision ? <Detail label={m.proof_tech_previous_commitment()} value={revision.parentCommitment} mono /> : null}
      </dl>
      <p className="proof-technical-note">{m.proof_tech_disclaimer()}</p>
    </details>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-mono={mono || undefined}>{value}</dd>
    </div>
  );
}
