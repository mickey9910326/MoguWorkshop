import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { verifyCode, VALIDITY_SEC } from '../src/drops/code.js';

const SEED_HEX = '1f8b3c5d7e9a0b2c4d6e8f01234567899876543210fedcba0123456789abcdef';
const VECTORS = [
  [1786000000, '123456789012345678',
    'MOGUGI-anQygAG2m0umMPNOVGVzdFVzZXLVuYq7jrWgngUFY2_nLbuZ72cqZ7u7LSSwyF94' +
    'KcFUbBGkFgvdkSz7D3zkYc4lrrsxcsh0elF_o-Uc0JvVMo0P'],
  [1786000000, '1',
    'MOGUGI-anQygAAAAAAAAAAB5Zyw5Z-f56Oo6I-Hxje5kUEo5LimKxKXvdc4JkiBMQE7ywyk' +
    'g1KML3boueBd04n82a-2G73MCzJ8ijw7Mswav3NmeZMdS6V7eU22Dw'],
  [0, '18446744073709551615',
    'MOGUGI-AAAAAP__________gjQpMorlbN1tIdY7rywSoZMSeMAWDj1meJBgf6OxTW_tET94' +
    'PuEvGhgX7Wt2Ne59z8J2Ez9sos2d3xBl9SOMCQ'],
  [4294967295, '0',
    'MOGUGI-_____wAAAAAAAAAA8J-NhCDDqcyBIEHjgIBCWR2q5V3A3aQWK5Tt3dlyARhsOCnc' +
    '94V6fvVbMTbUT1M_BWQ83Yzu9jXZ0qxkFHMBwErZ-dUtudyS65IoAOBUBw'],
];

const priv = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(SEED_HEX, 'hex')]),
  format: 'der', type: 'pkcs8',
});
const PUB_HEX = Buffer.from(createPublicKey(priv).export({ format: 'jwk' }).x, 'base64url').toString('hex');

test('golden vectors verify', async () => {
  for (const [issuedAt, userId, code] of VECTORS) {
    assert.deepEqual(await verifyCode(code, PUB_HEX, issuedAt + 60), { ok: true, userId, issuedAt });
  }
});

test('tampered signature is invalid', async () => {
  const code = VECTORS[0][2];
  const last = code.endsWith('A') ? 'B' : 'A';
  assert.deepEqual(await verifyCode(code.slice(0, -1) + last, PUB_HEX, VECTORS[0][0] + 60),
    { ok: false, reason: 'invalid' });
});

test('wrong prefix / bad base64 / too short are invalid', async () => {
  const now = VECTORS[0][0] + 60;
  const inv = { ok: false, reason: 'invalid' };
  assert.deepEqual(await verifyCode(VECTORS[0][2].replace('MOGUGI-', 'XOGUGI-'), PUB_HEX, now), inv);
  assert.deepEqual(await verifyCode('MOGUGI-!!!not base64!!!', PUB_HEX, now), inv);
  assert.deepEqual(await verifyCode('MOGUGI-QUJD', PUB_HEX, now), inv);
  assert.deepEqual(await verifyCode('', PUB_HEX, now), inv);
  assert.deepEqual(await verifyCode(VECTORS[0][2], 'zz', now), inv);
  assert.deepEqual(await verifyCode(VECTORS[0][2], '', now), inv);
});

test('codes issued more than 5 minutes in the future are refused', async () => {
  const [issuedAt, userId, code] = VECTORS[0];
  assert.deepEqual(await verifyCode(code, PUB_HEX, issuedAt - 300), { ok: true, userId, issuedAt });
  assert.deepEqual(await verifyCode(code, PUB_HEX, issuedAt - 301), { ok: false, reason: 'invalid' });
});

test('expired after 30 days', async () => {
  const [issuedAt, , code] = VECTORS[0];
  assert.equal(VALIDITY_SEC, 30 * 24 * 3600);
  assert.deepEqual(await verifyCode(code, PUB_HEX, issuedAt + VALIDITY_SEC + 1), { ok: false, reason: 'expired' });
  assert.equal((await verifyCode(code, PUB_HEX, issuedAt + VALIDITY_SEC)).ok, true);
});
