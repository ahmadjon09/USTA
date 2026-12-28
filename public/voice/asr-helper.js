/**
 * Optional helper thread for tinyasr's threaded WASM build.
 *
 * The main ASR worker creates one of these only after cross-origin isolation
 * and SharedArrayBuffer are available. Each helper gets the same compiled
 * module on shared memory, but its own stack and thread-local storage. If the
 * helper cannot start, the main worker terminates it and uses the single-thread
 * WASM build instead.
 */

self.onmessage = (event) => {
  const options = event.data;
  try {
    const instance = new WebAssembly.Instance(options.mod, {
      env: {
        memory: options.memory,
        now: () => performance.now() / 1000,
        parallel_for: () => {
          throw new Error('nested parallel step');
        },
      },
    }).exports;
    instance.__stack_pointer.value = options.top;
    instance.__wasm_init_tls(options.tls);
    self.postMessage('up');

    const ctl = options.ctl;
    const runTask = instance[`${options.name}_web_task`];
    if (typeof runTask !== 'function') throw new Error('not a threaded tinyasr build');
    let seen = 0;
    for (;;) {
      for (let k = 0; Atomics.load(ctl, 0) === seen; k++) {
        if (k > options.spin) Atomics.wait(ctl, 0, seen);
      }
      seen = Atomics.load(ctl, 0);
      const n = ctl[1];
      const task = ctl[4];
      const ctx = ctl[5];
      for (;;) {
        const i = Atomics.add(ctl, 2, 1);
        if (i >= n) break;
        runTask(task, ctx, i);
      }
      Atomics.add(ctl, 3, 1);
      Atomics.notify(ctl, 3);
    }
  } catch (error) {
    self.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
