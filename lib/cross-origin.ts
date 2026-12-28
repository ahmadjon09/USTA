/**
 * Optional cross-origin isolation for tinyasr's threaded WASM build.
 *
 * The default recognizer is single-threaded and needs no COOP/COEP headers.
 * Set TINYASR_ENABLE_THREADS=1 at build/start time to opt in. Enabling COEP can
 * affect third-party resources elsewhere on the page, so it is deliberately
 * opt-in rather than silently changing the whole application's embedding policy.
 */
export function crossOriginIsolationHeaders(
  enabled = process.env.TINYASR_ENABLE_THREADS === '1',
): Record<string, string> {
  if (!enabled) return {};
  return {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
}
