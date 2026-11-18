const CHANNEL = 'usta-session';

/** Only a change signal, never a credential or profile. Tabs that do not
 * support BroadcastChannel still revalidate auth on focus and requests. */
export function announceSessionChange() {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage('changed');
    channel.close();
  } catch {
    /* Optional on restricted browsers. */
  }
}

export function watchSessionChange(onChange: () => void) {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent) => {
      if (event.data === 'changed') onChange();
    };
    return () => channel.close();
  } catch {
    return () => {};
  }
}
