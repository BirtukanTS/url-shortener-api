import { describe, expect, it } from 'vitest';
import { CUSTOM_CODE_REGEX, generateCode, isReservedCode } from '../src/lib/code';

describe('generateCode', () => {
  it('returns a 7 character base62 string by default', () => {
    expect(generateCode()).toMatch(/^[0-9A-Za-z]{7}$/);
  });

  it('respects a custom length', () => {
    expect(generateCode(12)).toHaveLength(12);
  });

  it('rarely collides', () => {
    const codes = new Set(Array.from({ length: 5000 }, () => generateCode()));
    expect(codes.size).toBe(5000);
  });
});

describe('custom code rules', () => {
  it('accepts letters, numbers, dash and underscore', () => {
    expect(CUSTOM_CODE_REGEX.test('my-link_1')).toBe(true);
  });

  it('rejects too short, too long, or unsafe characters', () => {
    expect(CUSTOM_CODE_REGEX.test('ab')).toBe(false);
    expect(CUSTOM_CODE_REGEX.test('a'.repeat(33))).toBe(false);
    expect(CUSTOM_CODE_REGEX.test('bad code')).toBe(false);
    expect(CUSTOM_CODE_REGEX.test('a/b')).toBe(false);
  });

  it('reserves paths used by the app', () => {
    expect(isReservedCode('api')).toBe(true);
    expect(isReservedCode('ui')).toBe(true);
    expect(isReservedCode('DOCS')).toBe(true);
    expect(isReservedCode('hello')).toBe(false);
  });
});
