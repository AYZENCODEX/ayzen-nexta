import { Router } from 'express';
import { and, count, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { auditLog, users } from '../../db/schema';
import type { DB } from '../../db/types';
import { asyncHandler } from '../lib/http';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const query = pagingQuery.extend({
  actorId: z.uuid().optional(),
  action: z.string().min(1).max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export function auditRouter(db: DB) {
  const r = Router();
  r.get('/', requireAuth, requirePerm('audit:read'), asyncHandler(async (req, res) => {
    const q = query.parse(req.query);
    const conds: SQL[] = [];
    if (q.actorId) conds.push(eq(auditLog.actorId, q.actorId));
    if (q.action) conds.push(eq(auditLog.action, q.action));
    if (q.from) conds.push(gte(auditLog.createdAt, q.from));
    if (q.to) conds.push(lte(auditLog.createdAt, q.to));
    const where = conds.length ? and(...conds) : undefined;

    const [rows, [total]] = await Promise.all([
      db
        .select({
          id: auditLog.id, action: auditLog.action, entity: auditLog.entity, entityId: auditLog.entityId,
          meta: auditLog.meta, ip: auditLog.ip, createdAt: auditLog.createdAt,
          actorId: users.id, actorUsername: users.username,
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorId))
        .where(where)
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db.select({ n: count() }).from(auditLog).where(where),
    ]);
    res.json({
      items: rows.map(({ actorId, actorUsername, ...rest }) => ({
        ...rest,
        actor: actorId ? { id: actorId, username: actorUsername } : null,
      })),
      total: total?.n ?? 0,
      page: q.page,
      pageSize: q.pageSize,
    });
  }));
  return r;
}
