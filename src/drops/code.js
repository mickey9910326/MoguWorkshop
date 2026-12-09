// MOGUGI activation code verification (mirrors mogugi lib/license/code.go decodeCode).
export const VALIDITY_SEC = 30 * 24 * 3600;
// Codes issued in the future are refused beyond this clock skew (same as mogugi's check).
export const MAX_SKEW_SEC = 5 * 60;

const PREFIX = 'MOGUGI-';
const HEADER_LEN = 12;
const SIG_LEN = 64;
const INVALID = { ok: false, reason: 'invalid' };

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function b64urlDecode(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export async function verifyCode(code, pubKeyHex, nowSec) {
  try {
    const pub = hexToBytes((pubKeyHex ?? '').trim());
    if (!pub || pub.length !== 32 || typeof code !== 'string') return INVALID;
    code = code.trim();
    if (!code.startsWith(PREFIX)) return INVALID;
    const raw = b64urlDecode(code.slice(PREFIX.length));
    if (!raw || raw.length < HEADER_LEN + SIG_LEN) return INVALID;

    const payload = raw.subarray(0, raw.length - SIG_LEN);
    const sig = raw.subarray(raw.length - SIG_LEN);
    const key = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
    if (!(await crypto.subtle.verify('Ed25519', key, sig, payload))) return INVALID;

    try {
      new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(HEADER_LEN));
    } catch {
      return INVALID;
    }
    const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const issuedAt = dv.getUint32(0);
    const userId = dv.getBigUint64(4).toString();
    if (issuedAt > nowSec + MAX_SKEW_SEC) return INVALID;
    if (nowSec > issuedAt + VALIDITY_SEC) return { ok: false, reason: 'expired' };
    return { ok: true, userId, issuedAt };
  } catch {
    return INVALID;
  }
}
