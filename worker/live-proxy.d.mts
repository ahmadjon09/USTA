export interface UpstreamHandshakeResponse {
  status: number;
  webSocket?: any;
  json?: () => Promise<any>;
  body?: { cancel?: () => Promise<unknown> } | null;
}

export interface LiveProxyOptions {
  appWorker: {
    fetch(request: Request, env: any, ctx: any): Promise<Response>;
  };
  fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<UpstreamHandshakeResponse>;
  setupTimeoutMs?: number;
}

export interface LiveProxy {
  fetch(
    request: Request,
    env: Record<string, unknown>,
    ctx: unknown,
  ): Promise<Response | null> | null;
}

export function createLiveProxy(options: LiveProxyOptions): LiveProxy;
