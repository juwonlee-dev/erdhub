import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * 빌링키 암호화(AES-256-GCM). DB 백업이 새어 나가도 BILLING_SECRET 없이는 읽을 수 없다.
 * owner(구독 id)를 함께 묶어, 다른 구독의 값으로 바꿔 넣으면 풀리지 않는다
 */
export function createVault(secret: string) {
  const key = createHash('sha256').update(secret).digest();
  return {
    seal(value: string, owner: string): string {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(owner));
      const data = Buffer.concat([c.update(value, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
    },
    open(sealed: string, owner: string): string {
      const b = Buffer.from(sealed, 'base64');
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(owner))
        .setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    },
  };
}
