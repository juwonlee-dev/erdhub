import { describe, expect, it } from 'vitest';
import { atLeast } from './access.js';

describe('atLeast', () => {
  it('역할 순서: 뷰어 < 댓글 작성자 < 편집자 < 소유자', () => {
    expect(atLeast('EDITOR', 'COMMENTER')).toBe(true);
    expect(atLeast('VIEWER', 'EDITOR')).toBe(false);
    expect(atLeast('OWNER', 'EDITOR')).toBe(true);
    expect(atLeast(null, 'VIEWER')).toBe(false);
  });
});
