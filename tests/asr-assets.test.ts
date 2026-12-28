import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ASR_CACHE_SECONDS,
  ASR_MODEL_PATH,
  ASR_MODEL_REPO,
  ASR_RUNTIME_DIR,
  ASR_RUNTIME_FILES,
  resolveAsrRuntimeFile,
  ASR_RUNTIME_URL,
  ASR_TRANSFORMERS_VERSION,
  ASR_WASM_BASENAME,
  ASR_WASM_FILES,
  resolveAsrModelFile,
} from '@/lib/asr-model';
import { isPublicApi } from '@/lib/security-policy';
import { VOICE_ASR_MODEL_ID } from '@/lib/voice-assistant';

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const repoPath = (file: string) => `${ASR_MODEL_REPO}/${file}`.split('/');

describe('legacy Transformers.js asset policy (not the active TinyASR worker)', () => {
  it('keeps the legacy runtime and model proxy on our origin', () => {
    // Regression: the old worker imported Transformers.js from
    // cdn.jsdelivr.net and the model from huggingface.co. The CSP blocks both,
    // so every legacy voice hold failed with `Refused to connect`. TinyASR has
    // a separate pinned raw-GitHub asset catalog in tinyasr-store.ts.
    const thirdPartyUrl = /['"`]https:\/\/[^'"`\s]*(?:huggingface\.co|jsdelivr)/;
    for (const file of [
      '../lib/client/tinyasr-worker.ts',
      '../lib/client/on-device-asr.ts',
      '../lib/client/tinyasr-store.ts',
    ]) {
      expect(read(file)).not.toMatch(thirdPartyUrl);
    }
    for (const asset of [ASR_MODEL_PATH, ASR_RUNTIME_DIR, ASR_RUNTIME_URL]) {
      expect(asset.startsWith('/')).toBe(true);
    }
    expect(ASR_RUNTIME_URL).toBe(`/asr/${ASR_TRANSFORMERS_VERSION}/transformers.min.js`);
    expect(ASR_WASM_FILES).toEqual([`${ASR_WASM_BASENAME}.wasm`, `${ASR_WASM_BASENAME}.mjs`]);
  });

  it('uses a repo-shaped legacy model id so the old worker resolves the local path', () => {
    // The legacy Transformers.js worker only joins `env.localModelPath` for
    // valid HF ids (`owner/name`); a bare folder name would fall back to the
    // remote host. This constant is not used by the TinyASR worker.
    expect(VOICE_ASR_MODEL_ID).toBe(ASR_MODEL_REPO);
    expect(VOICE_ASR_MODEL_ID).toMatch(/^[\w.-]+\/[\w.-]+$/);
  });

  it('serves the runtime from our origin, pinned to one version', () => {
    expect(ASR_RUNTIME_DIR).toBe(`/asr/${ASR_TRANSFORMERS_VERSION}/`);
    const bundle = resolveAsrRuntimeFile(ASR_TRANSFORMERS_VERSION, ['transformers.min.js']);
    expect(bundle?.upstreamUrl).toBe(
      `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${ASR_TRANSFORMERS_VERSION}/dist/transformers.min.js`,
    );
    expect(bundle?.contentType).toContain('javascript');
    const wasm = resolveAsrRuntimeFile(ASR_TRANSFORMERS_VERSION, [
      'ort-wasm-simd-threaded.jsep.wasm',
    ]);
    expect(wasm?.contentType).toBe('application/wasm');
    // Anything else — another version, another file, another package — is 404.
    for (const [version, file] of [
      ['3.5.1', ['transformers.min.js']],
      [ASR_TRANSFORMERS_VERSION, ['../../package.json']],
      [ASR_TRANSFORMERS_VERSION, ['config.json']],
      [ASR_TRANSFORMERS_VERSION, []],
      ['', ['transformers.min.js']],
    ] as const)
      expect(resolveAsrRuntimeFile(version, [...file])).toBeNull();
    expect(ASR_RUNTIME_FILES).toHaveLength(3);
  });

  it('keeps the runtime version and file names in sync with the prepare script', () => {
    const script = read('../scripts/prepare-asr.mjs');
    expect(script).toContain(`const VERSION = '${ASR_TRANSFORMERS_VERSION}'`);
    expect(script).toContain("'transformers.min.js'");
    expect(script).toContain(ASR_WASM_BASENAME);
  });

  it('proxies only the allowlisted files of the pinned model repo', () => {
    expect(resolveAsrModelFile(repoPath('config.json'))).toEqual({
      upstreamUrl: `https://huggingface.co/${ASR_MODEL_REPO}/resolve/main/config.json`,
      contentType: 'application/json',
      cacheSeconds: ASR_CACHE_SECONDS,
    });
    expect(
      resolveAsrModelFile([...ASR_MODEL_REPO.split('/'), 'onnx', 'encoder_model_quantized.onnx']),
    ).toEqual({
      upstreamUrl: `https://huggingface.co/${ASR_MODEL_REPO}/resolve/main/onnx/encoder_model_quantized.onnx`,
      contentType: 'application/octet-stream',
      cacheSeconds: ASR_CACHE_SECONDS,
    });
    for (const name of [
      'preprocessor_config.json',
      'tokenizer.json',
      'tokenizer_config.json',
      'generation_config.json',
      'merges.txt',
    ])
      expect(resolveAsrModelFile(repoPath(name))?.upstreamUrl).toContain(`/resolve/main/${name}`);
    // Some conversions keep the graphs at the repo root instead of `onnx/`.
    expect(resolveAsrModelFile(repoPath('encoder_model_quantized.onnx'))?.contentType).toBe(
      'application/octet-stream',
    );
  });

  it('is not an open proxy', () => {
    for (const segments of [
      [],
      ['config.json'],
      ['other/model/config.json'],
      [`${ASR_MODEL_REPO}/../other/config.json`.split('/')].flatMap((parts) => parts),
      repoPath('../other/config.json'),
      repoPath('config.json/../../secret.json'),
      repoPath('onnx/model.onnx?size=1'),
      repoPath('pytorch_model.bin'),
      repoPath('scripts/install.sh'),
      repoPath('README.md'),
      ['davron112', 'whisper-tiny-uz-onnx'],
      ['davron112', 'whisper-tiny-uz-onnx', ''],
      ['davron112', 'whisper-tiny-uz-onnx', 'onnx', '..', 'config.json'],
    ])
      expect(resolveAsrModelFile(segments)).toBeNull();
  });

  it('accepts the graphs wherever a conversion put them', () => {
    for (const file of [
      'onnx/decoder_model_merged_quantized.onnx',
      'onnx/encoder_model_quantized.onnx',
      'encoder_model.onnx',
    ])
      expect(resolveAsrModelFile(repoPath(file))?.contentType).toBe('application/octet-stream');
  });

  it('stays behind the authenticated API gate in production', () => {
    // The proxy is only reachable with a session (the middleware gate); the
    // browser worker fetches it same-origin, so the cookie is always sent.
    expect(isPublicApi(`/api/ai/model/${ASR_MODEL_REPO}/config.json`, 'GET')).toBe(false);
  });
});
