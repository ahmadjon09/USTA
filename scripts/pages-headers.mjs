const ISOLATION_HEADERS = [
  '  Cross-Origin-Opener-Policy: same-origin',
  '  Cross-Origin-Embedder-Policy: require-corp',
];

/**
 * Pages serves public files directly from its asset layer. Next's route
 * headers therefore cannot add COOP/COEP to those responses. Opt in at the
 * Pages artifact level as well as in the application worker.
 *
 * Add the policy to every existing rule instead of relying on a global rule
 * being merged with more specific rules. The exact root rule also covers a
 * static index.html when one is present.
 */
export function withPagesIsolationHeaders(headers, enabled = false) {
  if (!enabled) return headers;
  const lines = headers.split('\n');
  const hasGlobalRule = lines.some((line) => line.trim() === '/*');
  const hasRootRule = lines.some((line) => line.trim() === '/');
  const output = [];
  let hasRule = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const isRule = /^\/\S*$/.test(trimmed);
    if (isRule) {
      hasRule = true;
      output.push(line);
      if (!hasGlobalRule || trimmed === '/*') output.push(...ISOLATION_HEADERS);
    } else {
      output.push(line);
    }
  }

  if (!hasRule) return `/*\n${ISOLATION_HEADERS.join('\n')}\n\n${headers}`;
  if (!hasGlobalRule && !hasRootRule) output.unshift('/', ...ISOLATION_HEADERS, '');
  return output.join('\n');
}
