export function randomId(bytes = 24) {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url');
}
export function shortId() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(5)))
    .toString('hex')
    .toUpperCase();
}
