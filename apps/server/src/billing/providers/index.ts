import type { Config } from '../../config.js';
import { tossProvider } from './toss.js';
import type { PaymentProvider } from './types.js';

/** .env에 키가 있는 결제 모듈만 켠다. 하나도 없으면 결제 화면 자체가 보이지 않는다 */
export function providersFrom(config: Config): PaymentProvider[] {
  const list: PaymentProvider[] = [];
  if (config.TOSS_CLIENT_KEY && config.TOSS_SECRET_KEY)
    list.push(
      tossProvider({ clientKey: config.TOSS_CLIENT_KEY, secretKey: config.TOSS_SECRET_KEY }),
    );
  return list;
}
