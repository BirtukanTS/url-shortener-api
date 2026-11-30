import { randomInt } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Random base62 code. 7 characters gives 62^7 (about 3.5 trillion) possibilities. */
export function generateCode(length = 7): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}

export const CUSTOM_CODE_REGEX = /^[A-Za-z0-9_-]{3,32}$/;

// Paths the app itself uses; they can never be short codes.
const RESERVED = new Set(['api', 'docs', 'health', 'ui', 'favicon.ico', 'robots.txt']);

export function isReservedCode(code: string): boolean {
  return RESERVED.has(code.toLowerCase());
}
