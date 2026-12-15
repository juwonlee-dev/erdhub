import { eq } from 'drizzle-orm';
import { DEFAULT_PLAN_SETTINGS, type PlanSettings } from './billing/plans.js';
import type { Db } from './db/index.js';
import { appSettings } from './db/schema.js';

export interface Maintenance {
  on: boolean;
  /** 비어 있으면 기본 문구 */
  message: string;
}

const KEY = 'maintenance';
const PLANS_KEY = 'plans';

/** 서비스 설정. 요청마다 DB를 읽지 않게 메모리에 두고, 바꿀 때만 쓴다(서버 1대 기준) */
export function createSettings(db: Db) {
  let maintenance: Maintenance = { on: false, message: '' };
  let plans = DEFAULT_PLAN_SETTINGS;

  const read = async (key: string) =>
    (await db.select().from(appSettings).where(eq(appSettings.key, key)))[0]?.value;
  const write = (key: string, value: object, by: string) =>
    db
      .insert(appSettings)
      .values({ key, value, updatedBy: by })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value, updatedBy: by, updatedAt: new Date() },
      });

  return {
    get maintenance() {
      return maintenance;
    },
    get plans() {
      return plans;
    },
    async load() {
      const saved = await read(KEY);
      if (saved) maintenance = saved as Maintenance;
      const savedPlans = await read(PLANS_KEY);
      if (savedPlans) {
        // 나중에 생긴 한도는 저장된 값에 없으므로 기본값으로 채운다
        const { enforce, limits } = savedPlans as PlanSettings;
        const base = DEFAULT_PLAN_SETTINGS.limits;
        plans = {
          enforce,
          limits: {
            FREE: { ...base.FREE, ...limits.FREE },
            PRO: { ...base.PRO, ...limits.PRO },
            TEAM: { ...base.TEAM, ...limits.TEAM },
          },
        };
      }
    },
    async setMaintenance(value: Maintenance, by: string) {
      await write(KEY, value, by);
      maintenance = value;
    },
    async setPlans(value: PlanSettings, by: string) {
      await write(PLANS_KEY, value, by);
      plans = value;
    },
  };
}

export type Settings = ReturnType<typeof createSettings>;
