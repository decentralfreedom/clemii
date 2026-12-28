// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The audio-to-text tool: its pages, the paths that need its relaxed headers,
// and the speech model it downloads once. The server and the page read this
// one file, so the headers, the model route and the download never disagree.

/** The tool's page in each language; the German address is German, as the blog's are. */
export const audioToTextPaths = { en: "/audio-to-text", de: "/de/audio-transkribieren" } as const;

/** Where the page sends speech, one piece at a time (server/speech.ts): 16 kHz mono, 16-bit samples. */
export const speechPath = "/speech/transcribe";
/** The same for the pieces of a finished recording: they wait for whoever is speaking. */
export const speechFilePath = "/speech/transcribe-file";
/** Where the page asks which voices speak in a piece, when the visitor wants people told apart. */
export const voicesPath = "/speech/voices";
/** The longest piece the server takes: 30 seconds. The page sends 20 at most. */
/** How much of one recording or file the web writes down. Whole meetings are what the Mac app is for. */
export const freeSeconds = 10 * 60;
export const maxSpeechBytes = 30 * 16_000 * 2;

/**
 * The worker, its chunks and the speech runtime's WebAssembly are built here
 * (vite.config.ts), apart from the site's other code, so only these files and
 * the two pages get the tool's headers (server/http/tool-headers.ts).
 */
export const transcriberAssetPrefix = "/tools/transcribe/";

/**
 * The origin that serves the model's parts: a Cloudflare R2 bucket behind clemii's own
 * domain (docs/operations/transcription-model.md). The tool's pages may connect to it
 * (server/http/tool-headers.ts); tests point both the page and the server elsewhere
 * with CLEMII_MODEL_ORIGIN.
 */
export const defaultModelOrigin = "https://models.clemii.com";

/** CLEMII_MODEL_ORIGIN as an origin, or the default: HTTPS, or HTTP on this machine for tests. */
export function modelOriginFrom(env: Record<string, string | undefined>) {
  const value = env.CLEMII_MODEL_ORIGIN || defaultModelOrigin;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("CLEMII_MODEL_ORIGIN must be an origin such as https://models.clemii.com"); }
  const local = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.origin !== value.replace(/\/$/, "")) {
    throw new Error("CLEMII_MODEL_ORIGIN must be an origin such as https://models.clemii.com");
  }
  return url.origin;
}

/** Each file is stored in parts of this size, well under Cloudflare's 512 MB per-file cache limit. */
export const modelPartBytes = 32 * 1024 * 1024;

export type ModelFile = {
  /** The file's name in the upstream repository. */
  name: string;
  size: number;
  /** SHA-256 of the whole file, as the upstream repository lists it. */
  sha256: string;
  /** SHA-256 of each part, in order. */
  parts: readonly string[];
};

/**
 * NVIDIA's Parakeet TDT 0.6B v3 (CC BY 4.0), as istupakov's int8 ONNX
 * conversion (CC BY 4.0), pinned to one commit. The publishing script checks
 * every part against these hashes before it uploads it, and the page checks
 * it again before it keeps or uses it.
 */
export const transcriptionModel = {
  id: "parakeet-tdt-0.6b-v3-int8",
  name: "Parakeet TDT 0.6B v3",
  repository: "istupakov/parakeet-tdt-0.6b-v3-onnx",
  revision: "14bad591109f9512ad41f964d38c55b3c5d4a67e",
  files: {
    encoder: {
      name: "encoder-model.int8.onnx",
      size: 636_386_400,
      sha256: "9aae7296cc0207f48dab8f983a8a359ec21cf7bdc224d0e70af1a817681cc441",
      parts: [
        "5c834445677ffe8804946c237bf40ade1a9387c2648b14b2ab079e504f84dcdf",
        "3f5f74671bd53a1b128dca52935a053d8d70dec1d9e43f2ddb0458fc0519da4b",
        "1f69450e37bcee2d190d5b838f9571b0b01179ccb7c893011541fee2b97335b9",
        "ec092684eb7bbc0b6a5b90e09876c2db751499fae28af4e8b7bf547ccaba655d",
        "5a279bea6c71465c58d58bcc0d92ec9a0825fc859a1272cfb39c1d43d5038fcb",
        "b12fe0873096f8e6ae22e943c26f20bd96ab6dac26dd3303a9a194fb4ed7b9b0",
        "a93ba9ce545c1bc24e31e52e188d39e79e2c9321b0419f7a7ee584bb48436293",
        "4fea46b8f52cbed4eb7ce441ec8ee63524659370fff2fa14fd26a23cdd4197a3",
        "d11b2ae337172c57c068780c566f30d6c85c189f634796041e8c42ef012d458e",
        "82677fbc07d50ba595529ac96775db84810e63291c0cd3829615dba4a4cf4d9a",
        "3c244dd26a9f2342090f15a1999d23b3b256c033d49b48cd1ee195008ba7ded5",
        "b2e1088bb56ad22f54480d7c09bd72bd498bd1f4d9171c2723a8e8c06312bf00",
        "724792d7f3b2d72774a92708cf925f8277d29e9d6c447db52b872467911475ee",
        "31e3646d14db8f749775a3055cfd5b539761b52a1c820508456d689ed83c5aee",
        "a8fa23ab2880ed8a10a173bf546482dd522b1208c5872d86b9ddf16860f07907",
        "063a0ec294d1c79e959cb1180719917f48aa55678702305ee8ae4a9252628689",
        "5d2b1e6d9e306eda4b812b58bb69868b5f45adb70a182a2a7231005809c3e87b",
        "04ba562de9058a6f10277b24fac707b41dc9caf3f19e4398e2f4e5acbf1d258b",
        "67795d2a2cfe0d2d8c81879dad8710794bca6e44510e3a18e8050bb459848dd7",
      ],
    },
    decoder: {
      name: "decoder_joint-model.int8.onnx",
      size: 23_543_873,
      sha256: "4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0",
      parts: ["4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0"],
    },
    vocabulary: {
      name: "vocab.txt",
      size: 93_939,
      sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
      parts: ["d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d"],
    },
  },
} as const satisfies {
  id: string; name: string; repository: string; revision: string;
  files: Record<"encoder" | "decoder" | "vocabulary", ModelFile>;
};

export type ModelFileKey = keyof typeof transcriptionModel.files;
/** A model as the route and the page read it; tests pass their own. */
export type TranscriptionModel = { id: string; repository: string; revision: string; files: Record<string, ModelFile> };

/** Every file of the model, in download order. */
export const modelFiles: readonly ModelFile[] = Object.values(transcriptionModel.files);

/** The download's size in bytes. */
export const modelBytes = modelFiles.reduce((sum, file) => sum + file.size, 0);

/** The object key of one part: <id>/<revision>/<file>.<nn>.bin. The revision in the key keeps it immutable. */
export function modelPartKey(file: ModelFile, index: number, model: TranscriptionModel = transcriptionModel) {
  return `${model.id}/${model.revision.slice(0, 12)}/${file.name}.${String(index).padStart(2, "0")}.bin`;
}

/** The address of one part at the model origin. */
export function modelPartUrl(origin: string, file: ModelFile, index: number) {
  return `${origin}/${modelPartKey(file, index)}`;
}

/** The byte range of one part within its file, end exclusive. */
export function modelPartRange(file: ModelFile, index: number) {
  const start = index * modelPartBytes;
  return { start, end: Math.min(file.size, start + modelPartBytes) };
}

/** The upstream address of a whole file, at the pinned commit. */
export function modelUpstreamUrl(file: ModelFile, base = "https://huggingface.co", model: TranscriptionModel = transcriptionModel) {
  return `${base.replace(/\/$/, "")}/${model.repository}/resolve/${model.revision}/${file.name}`;
}

/** Audio length buckets for the start and completion events: never the exact length. */
export function durationBucket(seconds: number) {
  if (seconds < 60) return "under-1-min";
  if (seconds < 600) return "1-10-min";
  if (seconds < 1800) return "10-30-min";
  if (seconds < 3600) return "30-60-min";
  return "over-60-min";
}
export const durationBuckets = ["under-1-min", "1-10-min", "10-30-min", "30-60-min", "over-60-min"] as const;
