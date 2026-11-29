import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// AES-256-GCM: [12-byte nonce][16-byte tag][ciphertext]. The associated data ties a chunk to its id.
export function seal(key: Buffer, plain: Buffer, aad?: Buffer): Buffer {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  if (aad) c.setAAD(aad);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([nonce, c.getAuthTag(), body]);
}

export function open(key: Buffer, sealed: Buffer, aad?: Buffer): Buffer {
  if (sealed.length < 28) throw new Error("Encrypted data is too short");
  const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
  if (aad) d.setAAD(aad);
  d.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
}

export const mac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest("hex");
export const newKey = () => randomBytes(32);
export const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

// Recovery key: 256 random bits written as 13 groups of Crockford base32 (no I, L, O, U), e.g. 7K3Q-…
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newRecoveryKey(): string {
  const bytes = randomBytes(33); // 264 bits → 52 symbols + 1 check symbol
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  const syms: string[] = [];
  for (let i = 0; i < 260; i += 5) syms.push(ALPHA[parseInt(bits.slice(i, i + 5), 2)]);
  const check = ALPHA[syms.reduce((s, ch) => s + ALPHA.indexOf(ch), 0) % 32];
  const all = syms.join("") + check;
  return all.match(/.{1,4}/g)!.join("-");
}
export function normalizeRecoveryKey(input: string): string | null {
  const s = input.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  if (s.length !== 53 || [...s].some((ch) => !ALPHA.includes(ch))) return null;
  const check = ALPHA[[...s.slice(0, 52)].reduce((t, ch) => t + ALPHA.indexOf(ch), 0) % 32];
  return check === s[52] ? s : null;
}
// A slow key from the recovery key, so guessing is expensive
export const recoveryKek = (normalized: string, salt: Buffer) => scryptSync(normalized, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
