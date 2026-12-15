import nodemailer from 'nodemailer';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}
/** 메일 보내는 곳. 보내지 못하면 reject */
export type SendMail = (mail: Mail) => Promise<void>;

/** SMTP 설정이 다 있을 때만(없거나 비밀번호가 빠졌으면 메일을 보내지 않고 앱 안의 알림만 쓴다) */
export function smtpFrom(
  c: Pick<Config, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'MAIL_FROM'>,
): SendMail | undefined {
  if (!c.SMTP_HOST || (c.SMTP_USER && !c.SMTP_PASS)) return undefined;
  const transport = nodemailer.createTransport({
    host: c.SMTP_HOST,
    port: c.SMTP_PORT,
    secure: c.SMTP_PORT === 465,
    // 465가 아니면 STARTTLS로 암호화한 뒤에만 비밀번호를 보낸다
    requireTLS: c.SMTP_PORT !== 465 && c.SMTP_USER !== '',
    ...(c.SMTP_USER ? { auth: { user: c.SMTP_USER, pass: c.SMTP_PASS } } : {}),
    connectionTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return async (mail) => {
    await transport.sendMail({ from: c.MAIL_FROM, ...mail });
  };
}

/** 실패하면 이만큼 뒤에 다시 보낸다. 서버가 꺼지면 사라지지만 앱 안의 알림은 남는다 */
const RETRY_MS = [60_000, 10 * 60_000];

export function createMail(app: FastifyInstance) {
  const send = app.deps.sendMail;
  let failed = false;

  async function attempt(mail: Mail, tries: number): Promise<void> {
    try {
      await send!(mail);
      failed = false;
    } catch (err) {
      failed = true;
      // 받는 사람 주소는 기록하지 않는다
      app.log.error({ err: (err as Error).message, tries }, '메일을 보내지 못했습니다');
      const wait = RETRY_MS[tries];
      if (wait) setTimeout(() => void attempt(mail, tries + 1), wait).unref();
    }
  }

  return {
    enabled: send !== undefined,
    /** 마지막으로 보낸 메일이 실패했는지 */
    get failed() {
      return failed;
    },
    /** 기다리지 않고 보낸다. 메일 때문에 하던 일이 실패하거나 늦어지지 않는다 */
    send(mail: Mail) {
      if (send) void attempt(mail, 0);
    },
  };
}

export type Mailer = ReturnType<typeof createMail>;
