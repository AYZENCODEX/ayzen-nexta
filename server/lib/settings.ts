// server/lib/settings.ts — typed settings registry on top of app_settings, 30 s in-memory cache.
// Backward compatible with S17/S19/S21: getSetting(db, key, fallback) and setSetting(db, key, value, userId) keep their signatures.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { appSettings, users } from '../../db/schema';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';
import { DAILY_MSG_TARGET } from '../../shared/dots';

const r2 = (n: number) => Math.round(n * 100) / 100;
const usd = z.number().min(0).max(100_000).transform(r2);

export type SettingGroup = 'general' | 'targets' | 'prices';
interface Def<S extends z.ZodType> { group: SettingGroup; label: string; hint: string; schema: S; default: z.output<S> }
const def = <S extends z.ZodType>(d: Def<S>): Def<S> => d;

/** key -> zod schema + default. A new editable setting = one entry here (and one form in the UI). */
export const SETTINGS = {
  daily_msg_target: def({
    group: 'general', label: 'Daily message target', hint: 'Messages an intern should send per day (auto outreach task + intern page).',
    schema: z.number().int().min(1).max(1000), default: DAILY_MSG_TARGET,
  }),
  report_cutoff_hour: def({
    group: 'general', label: 'Report cut-off hour (Dhaka)', hint: 'Hour of the day (0-23, Asia/Dhaka) after which a daily report counts as late.',
    schema: z.number().int().min(0).max(23), default: 23,
  }),
  manager_targets: def({
    group: 'targets', label: 'Manager targets', hint: 'Red flag thresholds on the manager sales page.',
    schema: z.strictObject({ msgsPerDay: z.number().int().min(1).max(1000), daysPerSale: z.number().int().min(1).max(31), salesPerMonth: z.number().int().min(0).max(1000) }),
    default: { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 },
  }),
  revenue_targets: def({
    group: 'targets', label: 'Revenue targets', hint: 'Monthly targets used by revenue-vs-target (USD).',
    schema: z.strictObject({ mrrUsd: usd, arpuUsd: usd, monthlyUsersTarget: z.number().int().min(0).max(1_000_000) }),
    default: { mrrUsd: 1000, arpuUsd: 3, monthlyUsersTarget: 300 },
  }),
  plan_prices: def({
    group: 'prices', label: 'Plan prices (USD)', hint: 'PDF 5.1: 1 month $3, 6 months $18, discounted 6 months $10. Only used for revenue-vs-target.',
    schema: z.strictObject({ '1m': usd, '6m': usd, '6m_discount': usd }).refine((p) => p['6m_discount'] <= p['6m'], { message: 'Discounted 6-month price cannot be above the 6-month price', path: ['6m_discount'] }),
    default: { '1m': 3, '6m': 18, '6m_discount': 10 },
  }),
};

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]['schema']>;
const REGISTRY = SETTINGS as unknown as Record<string, Def<z.ZodType>>;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const isSettingKey = (k: string): k is SettingKey => Object.prototype.hasOwnProperty.call(SETTINGS, k);

/** Validate a value for a registered key. Unknown key -> 404, bad value -> ZodError (same as every route body). */
export function parseSetting(key: string, raw: unknown): unknown {
  const d = REGISTRY[key];
  if (!isSettingKey(key) || !d) throw new DomainError('not_found', 'Unknown setting');
  return d.schema.parse(raw);
}

// ---------- cache (per DB object, so tests with several DBs stay isolated) ----------
const TTL_MS = 30_000;
type Entry = { found: boolean; value: unknown; at: number };
const caches = new WeakMap<object, Map<string, Entry>>();
const cacheOf = (db: DB) => { let c = caches.get(db); if (!c) { c = new Map(); caches.set(db, c); } return c; };
export function clearSettingsCache(db: DB) { cacheOf(db).clear(); }

/** Read a setting. Registered keys are validated; a stored value that no longer fits its schema falls back to `fallback`. */
export async function getSetting<T>(db: DB, key: string, fallback: T): Promise<T> {
  const c = cacheOf(db);
  const hit = c.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return (hit.found ? hit.value : fallback) as T;
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).limit(1);
  let found = !!row, value: unknown = row?.value;
  const d = REGISTRY[key];
  if (found && d) { const p = d.schema.safeParse(value); if (p.success) value = p.data; else found = false; }
  c.set(key, { found, value, at: Date.now() });
  return (found ? value : fallback) as T;
}

/** Typed read of a registered key (default from the registry). */
export const getRegistered = <K extends SettingKey>(db: DB, key: K): Promise<SettingValue<K>> =>
  getSetting(db, key, SETTINGS[key].default as SettingValue<K>);

/** Low-level write (no validation) — kept for S17/S19 callers. UI/API writes go through `updateSetting`. */
export async function setSetting(db: DB, key: string, value: unknown, userId: string | null): Promise<void> {
  await db.insert(appSettings).values({ key, value, updatedBy: userId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: userId, updatedAt: new Date() } });
  cacheOf(db).set(key, { found: true, value, at: Date.now() }); // this process sees it at once; other processes within 30 s
}

/** Validated write for a registered key. Returns the stored (parsed) value. */
export async function updateSetting(db: DB, key: string, raw: unknown, userId: string | null): Promise<unknown> {
  const value = parseSetting(key, raw);
  await setSetting(db, key, value, userId);
  return value;
}

export interface SettingItem {
  key: SettingKey; group: SettingGroup; label: string; hint: string;
  value: unknown; default: unknown; isDefault: boolean; updatedAt: Date | null; updatedBy: string | null;
}
/** Every registered key with its current value (reads the table directly, not the cache). */
export async function listSettings(db: DB): Promise<SettingItem[]> {
  const rows = await db.select({ key: appSettings.key, value: appSettings.value, updatedAt: appSettings.updatedAt, by: users.username })
    .from(appSettings).leftJoin(users, eq(users.id, appSettings.updatedBy));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return SETTING_KEYS.map((key) => {
    const d = SETTINGS[key] as Def<z.ZodType>;
    const row = byKey.get(key);
    const parsed = row ? d.schema.safeParse(row.value) : null;
    const ok = !!row && !!parsed?.success;
    return {
      key, group: d.group, label: d.label, hint: d.hint,
      value: ok ? parsed!.data : d.default, default: d.default, isDefault: !ok,
      updatedAt: ok ? row!.updatedAt : null, updatedBy: ok ? row!.by ?? null : null,
    };
  });
}
