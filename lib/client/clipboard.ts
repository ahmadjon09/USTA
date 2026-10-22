export async function copyText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {}
  // Embedded previews often disable Clipboard API; retain the user-gesture fallback.
  const input = document.createElement('textarea');
  input.value = text;
  input.setAttribute('readonly', '');
  input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(input);
  input.select();
  try {
    if (!document.execCommand('copy'))
      throw new Error('Nusxalash brauzer tomonidan cheklangan. Havolani qo‘lda nusxalang.');
  } finally {
    input.remove();
  }
}
