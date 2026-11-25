/** Stable key used to answer each Gemini Live tool call exactly once. */
export function liveToolCallKey(call: {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}) {
  const name = call.name ?? 'tool';
  return call.id ? `${call.id}:${name}` : `${name}:${JSON.stringify(call.args ?? {})}`;
}
