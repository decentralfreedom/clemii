// Signed proof fixtures for the recipient journeys: real ECDSA signatures and AES-GCM ciphertext,
// made per test, so the page verifies them exactly as it verifies a published proof.
import { expect, type APIRequestContext } from "@playwright/test";
import type { ReserveProofInput } from "../../shared/contracts/proof";
import {
  canonicalEnrollmentRequest,
  canonicalProofRequest,
  canonicalReceipt,
} from "../../shared/provenance/canonical";

export const e2eBaseUrl = process.env.CLEMII_E2E_BASE_URL ?? "http://127.0.0.1:4173";

export type ProofFixture = Awaited<ReturnType<typeof makeProofFixture>>;

export async function makeProofFixture(
  receiptExpiresAt?: string,
  dates: {
    createdAt: string;
    manifestExpiresAt: string;
  } | undefined = {
    createdAt: new Date("2026-08-01T12:00:00.000Z").toISOString(),
    manifestExpiresAt: "2026-08-31T12:00:00.789Z",
  },
  source: "microphone" | "keyboard" | "hush_history" = "microphone",
  manifestVersion: 1 | 2 = 2,
  options: { localAI?: boolean; displayName?: string | null; finalText?: string; durationMs?: number } = {},
) {
  const proofId = crypto.randomUUID();
  const parentProofId = crypto.randomUUID();
  const parentCommitment = encode(crypto.getRandomValues(new Uint8Array(32)));
  const firstVoiceSectionId = crypto.randomUUID();
  const secondVoiceSectionId = crypto.randomUUID();
  const slug = "test-proof-slug-4gJ8qA2pN7wK";
  const { createdAt, manifestExpiresAt } = dates ?? {
    createdAt: new Date("2026-08-01T12:00:00.000Z").toISOString(),
    manifestExpiresAt: "2026-08-31T12:00:00.789Z",
  };
  const installationKeys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const origin = source === "microphone" ? {
    capture: {
      source: "microphone",
      durationMs: options.durationMs ?? 3_200,
      sampleRate: 16_000,
      audioSha256: encode(crypto.getRandomValues(new Uint8Array(32))),
    },
    transcription: {
      rawText: "Perfect lets lock in Thursday at ten",
      modelId: "large-v3",
      modelDisplayName: "Large v3",
      language: "en",
    },
    transformations: [
      { kind: "cleanup", algorithmVersion: "basic-v1" },
      {
        kind: "local_ai",
        provider: "Apple Intelligence",
        model: "System model",
        persona: "Business",
        algorithmVersion: "persona-v1",
      },
    ],
    provenanceEvents: [
      {
        id: crypto.randomUUID(),
        occurredAt: "2026-08-01T11:59:55.000Z",
        kind: "voice_capture",
        durationMs: options.durationMs ?? 3_200,
        modelDisplayName: "Large v3",
      },
      {
        id: crypto.randomUUID(),
        occurredAt: "2026-08-01T11:59:59.000Z",
        kind: "cleanup_applied",
      },
      {
        id: crypto.randomUUID(),
        occurredAt: createdAt,
        kind: "local_ai_refined",
        modelDisplayName: "Apple Intelligence",
        persona: "Business",
      },
    ],
    aiEditShare: 0.28,
  } as const : source === "hush_history" ? {
      capture: { source: "hush_history" },
      sourceText: "Perfect, lets lock in Thursday at 10.",
      revision: {
        parentProofId,
        parentCommitment,
      },
      provenanceEvents: [
        {
          id: crypto.randomUUID(),
          occurredAt: "2026-07-30T14:30:00.000Z",
          kind: "voice_capture",
          durationMs: 12_400,
          modelDisplayName: "Large v3",
        },
        {
          id: crypto.randomUUID(),
          occurredAt: "2026-07-30T14:30:15.000Z",
          kind: "cleanup_applied",
        },
        {
          id: crypto.randomUUID(),
          occurredAt: "2026-07-30T14:32:00.000Z",
          kind: "voice_section_added",
          voiceSegmentId: firstVoiceSectionId,
          durationMs: 8_200,
          modelDisplayName: "Large v3",
        },
        {
          id: crypto.randomUUID(),
          occurredAt: "2026-07-30T14:34:00.000Z",
          kind: "voice_section_added",
          voiceSegmentId: secondVoiceSectionId,
          durationMs: 5_400,
          modelDisplayName: "Large v3",
        },
        {
          id: crypto.randomUUID(),
          occurredAt: "2026-08-01T11:59:45.000Z",
          kind: "manual_edit",
        },
        {
          id: crypto.randomUUID(),
          occurredAt: createdAt,
          kind: "revision_created",
          parentProofId,
          parentCommitment,
        },
      ],
      transformations: [
        { kind: "cleanup", algorithmVersion: "basic-v1" },
        { kind: "manual_hush_edit", algorithmVersion: "editor-v1" },
      ],
    } as const : {
      capture: { source: "keyboard" },
      sourceText: "Perfect, lets lock in Thursday at 10.",
      provenanceEvents: [
        {
          id: crypto.randomUUID(),
          occurredAt: "2026-08-01T11:59:00.000Z",
          kind: "message_started",
        },
        {
          id: crypto.randomUUID(),
          occurredAt: createdAt,
          kind: "manual_edit",
        },
      ],
      transformations: [
        { kind: "manual_hush_edit", algorithmVersion: "editor-v1" },
      ],
    } as const;
  const manifest = {
    version: manifestVersion,
    proofId,
    commitmentNonce: encode(crypto.getRandomValues(new Uint8Array(32))),
    createdAt,
    expiresAt: manifestExpiresAt,
    author: options.displayName === null ? { identityKind: "anonymous" } : { displayName: options.displayName ?? "Alex", identityKind: "self_declared" },
    ...origin,
    transformations: options.localAI === false ? origin.transformations.filter(item => item.kind !== "local_ai") : origin.transformations,
    provenanceEvents: manifestVersion === 2 ? origin.provenanceEvents.filter(event => options.localAI !== false || event.kind !== "local_ai_refined") : undefined,
    ...(options.localAI === false ? { aiEditShare: undefined } : {}),
    finalText: options.finalText ?? "Perfect, let's lock in Thursday at 10.",
  } as const;
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const manifestSignature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      installationKeys.privateKey,
      manifestBytes,
    ),
  );
  const installationPublicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", installationKeys.publicKey),
  );
  const proofPackage = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      manifest: encode(manifestBytes),
      manifestSignature: encode(manifestSignature),
      installationPublicKey: encode(installationPublicKey),
      signatureAlgorithm: "ES256",
    }),
  );
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const encryptionKey = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, [
    "encrypt",
  ]);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, encryptionKey, proofPackage),
  );
  const ciphertext = new Uint8Array(nonce.byteLength + encrypted.byteLength);
  ciphertext.set(nonce);
  ciphertext.set(encrypted, nonce.byteLength);

  const receipt = {
    version: 1 as const,
    keyId: "test-service-key",
    proofId,
    slug,
    commitment: await digest(manifestBytes),
    ciphertextSha256: await digest(ciphertext),
    ciphertextSize: ciphertext.byteLength,
    assuranceLevel: 2,
    createdAt,
    expiresAt: receiptExpiresAt ?? manifestExpiresAt,
  };
  const serviceKeys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const receiptSignature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      serviceKeys.privateKey,
      new TextEncoder().encode(canonicalReceipt(receipt)),
    ),
  );
  const servicePublicKey = await crypto.subtle.exportKey("jwk", serviceKeys.publicKey);

  return {
    proofId,
    slug,
    key: encode(keyBytes),
    ciphertext,
    manifest,
    installationKeys,
    metadata: {
      status: "valid",
      receipt,
      receiptSignature: encode(receiptSignature),
      servicePublicKey,
      ciphertextUrl: `${e2eBaseUrl}/v1/proofs/${slug}/content`,
    },
  };
}

export async function publishProof(
  request: APIRequestContext,
  fixture: ProofFixture,
): Promise<{ proofUrl: string; slug: string }> {
  const publicKey = encode(
    new Uint8Array(
      await crypto.subtle.exportKey("raw", fixture.installationKeys.publicKey),
    ),
  );
  const enrollmentChallenge = await postJson<Challenge>(
    request,
    "/v1/installations/challenges",
  );
  const installation = await postJson<Installation>(
    request,
    "/v1/installations/enroll",
    {
      challengeId: enrollmentChallenge.id,
      publicKey,
      signature: await signMessage(
        fixture.installationKeys.privateKey,
        canonicalEnrollmentRequest(
          enrollmentChallenge.id,
          publicKey,
          enrollmentChallenge.nonce,
        ),
      ),
      keyKind: "keychain",
      appVersion: "proof-e2e",
      platformVersion: "playwright",
    },
  );
  const publicationChallenge = await postJson<Challenge>(
    request,
    "/v1/proofs/challenges",
    { installationId: installation.id },
  );
  const unsigned: ReserveProofInput = {
    proofId: fixture.proofId,
    challengeId: publicationChallenge.id,
    installationId: installation.id,
    commitment: await digest(
      new TextEncoder().encode(JSON.stringify(fixture.manifest)),
    ),
    ciphertextSha256: await digest(fixture.ciphertext),
    ciphertextSize: fixture.ciphertext.byteLength,
    expiresAt: fixture.manifest.expiresAt,
    assuranceLevel: 2,
    signature: "pending",
  };
  const reservation = await postJson<Reservation>(request, "/v1/proofs", {
    ...unsigned,
    signature: await signMessage(
      fixture.installationKeys.privateKey,
      canonicalProofRequest(unsigned, publicationChallenge.nonce),
    ),
  });
  const upload = await request.put(reservation.uploadUrl, {
    headers: reservation.uploadHeaders,
    data: Buffer.from(fixture.ciphertext),
  });
  expect(upload.status()).toBe(204);
  const completed = await postJson<{ proofUrl: string }>(
    request,
    `/v1/proofs/${reservation.id}/complete`,
    { completionToken: reservation.completionToken },
  );
  return { ...completed, slug: reservation.slug };
}

type Challenge = { id: string; nonce: string };
type Installation = { id: string };
type Reservation = {
  id: string;
  slug: string;
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
  completionToken: string;
};

async function postJson<T>(
  request: APIRequestContext,
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await request.post(path, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as T;
}

async function signMessage(privateKey: CryptoKey, message: string): Promise<string> {
  return encode(
    new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        privateKey,
        new TextEncoder().encode(message),
      ),
    ),
  );
}

async function digest(bytes: Uint8Array): Promise<string> {
  return encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))));
}

function encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}
