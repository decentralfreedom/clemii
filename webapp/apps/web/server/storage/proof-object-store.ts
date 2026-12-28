export type UploadTarget = {
  url: string;
  headers: Record<string, string>;
};

/**
 * Encrypted proofs are uploaded through the service, wherever they are stored:
 * it checks size and digest before storing them, and the storage provider never
 * sees the sender's address.
 */
export function serviceUploadTarget(
  publicBaseUrl: string,
  input: { proofId: string; uploadToken: string; contentType: string },
): UploadTarget {
  const url = new URL(`/v1/proofs/${input.proofId}/content`, publicBaseUrl);
  url.searchParams.set("token", input.uploadToken);
  return { url: url.toString(), headers: { "content-type": input.contentType } };
}

export interface ProofObjectStore {
  createUploadTarget(input: {
    objectKey: string;
    proofId: string;
    uploadToken: string;
    contentLength: number;
    contentType: string;
  }): Promise<UploadTarget>;
  put(objectKey: string, bytes: Uint8Array): Promise<void>;
  get(objectKey: string): Promise<Uint8Array | null>;
  delete(objectKey: string): Promise<void>;
}

