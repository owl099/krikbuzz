import { describe, expect, it } from 'vitest';
import { requireJwtSecret } from '../src/server/env.js';

describe('requireJwtSecret', () => {
  it('returns the value when it is set to something real', () => {
    expect(requireJwtSecret('a-real-secret')).toBe('a-real-secret');
  });

  it('throws when missing', () => {
    expect(() => requireJwtSecret(undefined)).toThrow(/required/);
  });

  it('throws when still the .env.example placeholder value', () => {
    expect(() => requireJwtSecret('change-me-in-production')).toThrow(/placeholder/);
  });

  it('throws on an empty string', () => {
    expect(() => requireJwtSecret('')).toThrow();
  });
});
