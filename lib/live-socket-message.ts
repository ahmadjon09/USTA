/** Gemini Live sends JSON text messages; browsers may surface a WebSocket frame
 * as a string, Blob, or ArrayBuffer depending on the frame type/browser. */
export async function websocketMessageText(data: unknown): Promise<string | null> {
  if (typeof data === 'string') return data;
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data.text();
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
    return new TextDecoder().decode(data);
  return null;
}
