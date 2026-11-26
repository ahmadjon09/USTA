import openNextWorker from './.open-next/worker.js';

// Voice requests use the ordinary same-origin generateContent API handled by
// the Next route. No WebSocket relay, no ephemeral token, no key in the browser.
export default openNextWorker;
