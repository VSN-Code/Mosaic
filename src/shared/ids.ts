const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Random URL- and filename-safe id. 16 chars of base62 ≈ 95 bits of randomness. */
export function newId(size = 16): string {
  const bytes = new Uint8Array(size);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Ids end up in file names, so only allow a strict character set. */
export function isSafeId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID.test(id);
}
