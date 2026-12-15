import { describe, expect, it } from 'vitest';
import { isAllowedOrigin } from './origin.js';

describe('isAllowedOrigin', () => {
  const opts = { webOrigin: 'http://localhost:5173', extraOrigins: ['http://erd.example:8083'] };
  it('기본 주소와 추가 주소만 허용', () => {
    expect(isAllowedOrigin(opts, 'http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin(opts, 'http://erd.example:8083')).toBe(true);
    expect(isAllowedOrigin(opts, 'http://erd.example')).toBe(false);
    expect(isAllowedOrigin(opts, undefined)).toBe(false);
    expect(isAllowedOrigin({ webOrigin: 'http://localhost:5173' }, 'http://erd.example:8083')).toBe(
      false,
    );
  });
});
