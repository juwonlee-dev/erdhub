import { z } from 'zod';

const optional = z.string().trim().default('');

const schema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.url(),
    /** 웹 주소. 변경 요청의 Origin 검사에 쓴다 */
    WEB_ORIGIN: z.url(),
    /** WEB_ORIGIN 외에 허용할 웹 주소(쉼표 구분. 예: 포트포워딩한 외부 주소) */
    EXTRA_WEB_ORIGINS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      )
      .pipe(z.array(z.url())),
    /** OAuth 진행 쿠키 서명용 */
    SESSION_SECRET: z.string().min(32, '32자 이상이어야 합니다'),
    OIDC_ISSUER: z.url().default('https://accounts.google.com'),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    GOOGLE_REDIRECT_URI: z.url(),
    /** 항상 관리자인 계정 이메일(쉼표 구분, 대소문자 무시). DB가 아니라 환경 변수로만 정한다 */
    ADMIN_EMAILS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** 토스페이먼츠 API 개별 연동 키(둘 다 있어야 켜진다). test_ 키는 실제로 결제되지 않는다 */
    TOSS_CLIENT_KEY: optional.pipe(z.union([z.literal(''), z.string().regex(/^(test|live)_ck_/)])),
    TOSS_SECRET_KEY: optional.pipe(z.union([z.literal(''), z.string().regex(/^(test|live)_sk_/)])),
    /** 빌링키 암호화 키. 잃어버리거나 바꾸면 모든 구독자가 카드를 다시 등록해야 한다 */
    BILLING_SECRET: optional,
    /** 화면에 표시하는 사업자 정보(웹을 빌드할 때도 같은 값을 쓴다). 실제 결제를 열려면 있어야 한다 */
    BUSINESS_INFO: optional,
    /** 메일 보내는 서버. 비우면 메일을 보내지 않는다 */
    SMTP_HOST: optional,
    SMTP_PORT: z.coerce.number().int().positive().default(465),
    SMTP_USER: optional,
    SMTP_PASS: optional,
    /** 보내는 사람(예: ERDHub <no-reply@example.com>) */
    MAIL_FROM: optional,
  })
  .refine((c) => !c.SMTP_HOST || c.MAIL_FROM, {
    message: '메일을 켜려면 보내는 주소가 있어야 합니다',
    path: ['MAIL_FROM'],
  })
  .refine((c) => !c.TOSS_SECRET_KEY.startsWith('live_') || c.BUSINESS_INFO, {
    message: '실제 결제를 열려면 사업자 정보를 표시해야 합니다',
    path: ['BUSINESS_INFO'],
  })
  .refine((c) => c.TOSS_CLIENT_KEY.slice(0, 4) === c.TOSS_SECRET_KEY.slice(0, 4), {
    message: 'TOSS_CLIENT_KEY와 TOSS_SECRET_KEY는 둘 다 test_ 또는 둘 다 live_ 여야 합니다',
    path: ['TOSS_SECRET_KEY'],
  })
  .refine((c) => !c.TOSS_SECRET_KEY || c.BILLING_SECRET.length >= 32, {
    message: '결제를 켜려면 32자 이상이어야 합니다',
    path: ['BILLING_SECRET'],
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`환경 변수 오류:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
