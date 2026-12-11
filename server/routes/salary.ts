import { Router } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { scopeUserIds } from '../../db/queries/hierarchy';
import {
  getRule, internsInScope, listRules, monthPoints, periodDays, pickRule, salaryHistory, toSalaryRule, upsertRule, userPool,
} from '../../db/queries/salary';
import { pointsForUsers } from '../../db/queries/sales';
import type { DB } from '../../db/types';
import { POOLS } from '../../shared/roles';
import { computeSalary } from '../../shared/salary';
import { dhakaMonth } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { requireAnyPerm, requirePerm } from '../middleware/rbac';

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const periodQuery = z.object({ period: period.optional() });
const summaryQuery = pagingQuery.extend({ period: period.optional() });
const poolParam = z.enum([...POOLS, 'default']);
const ruleBody = z.strictObject({
  targetPoints: z.number().int().min(1).max(10_000),
  pointValue: z.number().min(0).max(1_000_000),
  baseAmount: z.number().min(0).max(100_000_000),
  poolBudget: z.number().min(0).max(1_000_000_000).nullable().optional(),
});

/** GET /api/me/salary — the signed-in user's own month: rule, points, estimate (computeSalary) and history. Mounted at /api/me/salary. */
export function meSalaryRouter(db: DB) {
  const r = Router();
  r.get('/', requireAuth, asyncHandler(async (req, res) => {
    const q = periodQuery.parse(req.query);
    const p = q.period ?? dhakaMonth();
    const rule = await getRule(db, await userPool(db, req.user!.id));
    const points = await monthPoints(db, req.user!.id, p);
    res.json({ period: p, rule, points, result: computeSalary(toSalaryRule(rule), points), history: await salaryHistory(db, req.user!.id, 12) });
  }));
  return r;
}

/** Rules + per-intern summary. Mounted at /api/salary. */
export function salaryRouter(db: DB) {
  const r = Router();

  // GET /api/salary/rules — default + every pool (a pool without its own row shows the default, isOverride false)
  r.get('/rules', requireAuth, requireAnyPerm('salary:read_all', 'settings:edit'), asyncHandler(async (_req, res) => {
    const rows = await listRules(db);
    res.json({
      items: [
        { pool: 'default', isOverride: true, rule: rows[0]! },
        ...POOLS.map((pool) => {
          const own = rows.find((x) => x.pool === pool);
          return { pool, isOverride: !!own, rule: own ?? { ...rows[0]!, pool } };
        }),
      ],
    });
  }));

  // PUT /api/salary/rules/:pool — pool = marketing|community|support|it|default
  r.put('/rules/:pool', requireAuth, requirePerm('settings:edit'), asyncHandler(async (req, res) => {
    const pool = poolParam.safeParse(req.params.pool);
    if (!pool.success) throw new DomainError('not_found', 'Unknown pool');
    const body = ruleBody.parse(req.body);
    const { before, after } = await upsertRule(db, pool.data === 'default' ? null : pool.data, body);
    await audit(req, 'salary.rule_update', 'salary_rule', undefined, { pool: pool.data, before, after });
    res.json({ pool: pool.data, rule: after });
  }));

  // GET /api/salary/summary?period=YYYY-MM — every intern in scope
  r.get('/summary', requireAuth, requirePerm('salary:read_all'), asyncHandler(async (req, res) => {
    const q = summaryQuery.parse(req.query);
    const p = q.period ?? dhakaMonth();
    const scope = await scopeUserIds(db, req.user!);
    const { rows, total } = await internsInScope(db, scope, q.page, q.pageSize);
    const rules = await listRules(db);
    const { from, to } = periodDays(p);
    const points = await pointsForUsers(db, rows.map((x) => x.userId), from, to);
    res.json({
      period: p, total, page: q.page, pageSize: q.pageSize,
      items: rows.map((x) => ({ ...x, points: points[x.userId] ?? 0, result: computeSalary(toSalaryRule(pickRule(rules, x.pool)), points[x.userId] ?? 0) })),
    });
  }));

  return r;
}
