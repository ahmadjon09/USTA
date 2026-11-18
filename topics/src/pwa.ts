export interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let pending: InstallPrompt | undefined;

export function registerPwa() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    pending = event as InstallPrompt;
  });
  window.addEventListener('appinstalled', () => {
    pending = undefined;
  });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/topics/sw.js', { scope: '/topics/', updateViaCache: 'none' })
      .catch(() => {
        // App data and navigation still work when private browsing disables SWs.
      });
  }
}

export async function promptInstall() {
  const event = pending;
  if (!event) return false;
  pending = undefined;
  try {
    await event.prompt();
    await event.userChoice;
    return true;
  } catch {
    return false;
  }
}
