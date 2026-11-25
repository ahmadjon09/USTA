import openNextWorker from './.open-next/worker.js';
import { createLiveProxy } from './worker/live-proxy.mjs';

const liveProxy = createLiveProxy({ appWorker: openNextWorker });

export default {
  async fetch(request, env, ctx) {
    const liveResponse = await liveProxy.fetch(request, env, ctx);
    if (liveResponse) return liveResponse;
    return openNextWorker.fetch(request, env, ctx);
  },
};
