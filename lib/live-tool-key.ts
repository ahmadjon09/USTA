/** Stable key for the same function and arguments, even if Gemini changes call id. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Stable key used to answer each Gemini Live tool call at most once in 3 s. */
export function liveToolCallKey(call: {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}) {
  return `${call.name ?? 'tool'}:${stableJson(call.args ?? {})}`;
}
