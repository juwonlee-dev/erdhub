import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5433/db',
  WEB_ORIGIN: 'http://localhost:5173',
  SESSION_SECRET: 's'.repeat(32),
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/callback',
};

describe('loadConfig', () => {
  it('기본값을 채운다', () => {
    expect(loadConfig(base)).toMatchObject({
      PORT: 3000,
      OIDC_ISSUER: 'https://accounts.google.com',
      ADMIN_EMAILS: [],
    });
  });

  it('추가 허용 웹 주소는 쉼표로 나누고, 주소가 아니면 거부한다', () => {
    expect(
      loadConfig({ ...base, EXTRA_WEB_ORIGINS: ' http://a.example:8083/ , https://b.example' })
        .EXTRA_WEB_ORIGINS,
    ).toEqual(['http://a.example:8083', 'https://b.example']);
    expect(loadConfig(base).EXTRA_WEB_ORIGINS).toEqual([]);
    expect(() => loadConfig({ ...base, EXTRA_WEB_ORIGINS: 'not a url' })).toThrow();
  });

  it('관리자 이메일은 쉼표로 나누고 소문자로 맞춘다', () => {
    expect(loadConfig({ ...base, ADMIN_EMAILS: ' A@x.com, ,b@Y.com ' }).ADMIN_EMAILS).toEqual([
      'a@x.com',
      'b@y.com',
    ]);
  });

  it('빠지거나 잘못된 값이 있으면 한국어로 알려 준다', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: undefined })).toThrow(/환경 변수 오류/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: 'short' })).toThrow(/32자 이상/);
  });
});
