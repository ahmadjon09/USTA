import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, HEAD } from '@/app/api/ai/model/[...file]/route';
import { GET as RUNTIME_GET, HEAD as RUNTIME_HEAD } from '@/app/asr/[version]/[...file]/route';
import { ASR_CACHE_SECONDS, ASR_MODEL_REPO, ASR_TRANSFORMERS_VERSION } from '@/lib/asr-model';

const segments = (file: string) => [...ASR_MODEL_REPO.split('/'), ...file.split('/')];
const params = (file: string) => ({ params: Promise.resolve({ file: segments(file) }) });
const request = (method = 'GET') =>
  new Request(`http://localhost/api/ai/model/${ASR_MODEL_REPO}/config.json`, { method });
const upstreamUrl = (file: string) =>
  `https://huggingface.co/${ASR_MODEL_REPO}/resolve/main/${file}`;

function upstream(body: BodyInit | null, init?: ResponseInit) {
  const mock = vi.fn(async (_url: string, _options?: RequestInit) => new Response(body, init));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ASR model proxy route', () => {
  it('streams an allowlisted file from the pinned repo with immutable caching', async () => {
    const mock = upstream(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-length': '3', 'content-type': 'application/json' },
    });
    const response = await GET(request(), params('config.json'));

    expect(mock).toHaveBeenCalledTimes(1);
    expect(mock.mock.calls[0]?.[0]).toBe(upstreamUrl('config.json'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.get('content-length')).toBe('3');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe(
      `public, max-age=${ASR_CACHE_SECONDS}, immutable`,
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('serves only headers for HEAD so the browser can probe a file', async () => {
    upstream(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-length': '3' } });
    const response = await HEAD(request('HEAD'), params('onnx/encoder_model_quantized.onnx'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(await response.text()).toBe('');
  });

  it('forwards an upstream 404 untouched and never caches failures', async () => {
    upstream(null, { status: 404 });
    const response = await GET(request(), params('generation_config.json'));
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('reports an unreachable or broken upstream as 502', async () => {
    upstream(null, { status: 500 });
    expect((await GET(request(), params('config.json'))).status).toBe(502);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    const failed = await GET(request(), params('config.json'));
    expect(failed.status).toBe(502);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    expect(await failed.json()).toMatchObject({ code: 'ASR_UPSTREAM' });
  });

  it('answers 404 for anything outside the allowlist without calling upstream', async () => {
    const mock = upstream(null, { status: 200 });
    for (const file of ['../config.json', 'pytorch_model.bin', 'README.md', 'install.sh']) {
      expect((await GET(request(), params(file))).status).toBe(404);
    }
    const other = await GET(request(), {
      params: Promise.resolve({ file: ['other', 'repo', 'config.json'] }),
    });
    expect(other.status).toBe(404);
    expect(mock).not.toHaveBeenCalled();
  });
});

describe('ASR runtime proxy route', () => {
  const runtimeRequest = (method = 'GET') =>
    new Request(`http://localhost/asr/${ASR_TRANSFORMERS_VERSION}/transformers.min.js`, { method });
  const runtimeParams = (version: string, file: string) => ({
    params: Promise.resolve({ version, file: file.split('/') }),
  });

  it('streams the pinned runtime bundle as JavaScript with immutable caching', async () => {
    const mock = upstream('export const env = {};', {
      status: 200,
      headers: { 'content-length': '21', 'content-type': 'application/javascript' },
    });
    const response = await RUNTIME_GET(
      runtimeRequest(),
      runtimeParams(ASR_TRANSFORMERS_VERSION, 'transformers.min.js'),
    );
    expect(mock.mock.calls[0]?.[0]).toBe(
      `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${ASR_TRANSFORMERS_VERSION}/dist/transformers.min.js`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('javascript');
    expect(response.headers.get('cache-control')).toBe(
      `public, max-age=${ASR_CACHE_SECONDS}, immutable`,
    );
    expect(await response.text()).toContain('export');
  });

  it('serves the ONNX Runtime wasm with the MIME type the loader expects', async () => {
    upstream(new Uint8Array([0, 97, 115, 109]), {
      status: 200,
      headers: { 'content-length': '4' },
    });
    const response = await RUNTIME_HEAD(
      runtimeRequest('HEAD'),
      runtimeParams(ASR_TRANSFORMERS_VERSION, 'ort-wasm-simd-threaded.jsep.wasm'),
    );
    expect(response.headers.get('content-type')).toBe('application/wasm');
  });

  it('404s every other version or file without calling upstream', async () => {
    const mock = upstream(null, { status: 200 });
    for (const [version, file] of [
      ['0.0.0', 'transformers.min.js'],
      [ASR_TRANSFORMERS_VERSION, 'package.json'],
      [ASR_TRANSFORMERS_VERSION, '../secret.js'],
    ]) {
      const response = await RUNTIME_GET(runtimeRequest(), runtimeParams(version, file));
      expect(response.status).toBe(404);
    }
    expect(mock).not.toHaveBeenCalled();
  });
});
