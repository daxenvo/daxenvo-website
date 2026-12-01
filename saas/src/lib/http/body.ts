export class BodyReadError extends Error {
  readonly status: 400 | 413;

  constructor(status: 400 | 413) {
    super(status === 413 ? "BODY_TOO_LARGE" : "INVALID_BODY");
    this.status = status;
  }
}

export async function readBoundedText(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new BodyReadError(400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => undefined);
        throw new BodyReadError(413);
      }
      chunks.push(value);
    }
    return new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks));
  } catch (error) {
    if (error instanceof BodyReadError) throw error;
    throw new BodyReadError(400);
  } finally {
    reader.releaseLock();
  }
}
