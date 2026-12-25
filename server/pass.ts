import { createHmac, timingSafeEqual } from 'node:crypto';

/** The longest a pass may be valid, so that a leaked one is of little use. */
const MAX_PASS_SECONDS = 40 * 60;

/**
 * A pass lets another application's signed-in user open the socket without an account here. That
 * application's server makes it from the shared GADHVANI_SECRET: "<expiry>.<signature>", where the
 * expiry is in Unix seconds and the signature is its HMAC-SHA256 in base64url.
 */
export function signPass(secret: string, expiry: number): string {
  return `${expiry}.${createHmac('sha256', secret).update(String(expiry)).digest('base64url')}`;
}

export function isValidPass(secret: string, pass: string, now = Date.now() / 1000): boolean {
  const expiry = Number(pass.split('.')[0]);
  if (!Number.isInteger(expiry) || expiry < now || expiry > now + MAX_PASS_SECONDS) return false;
  const given = Buffer.from(pass);
  const expected = Buffer.from(signPass(secret, expiry));
  return given.length === expected.length && timingSafeEqual(given, expected);
}
