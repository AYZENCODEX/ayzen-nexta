import type { Request } from 'express';
import { auditLog } from '../../db/schema';
import type { DB } from '../../db/types';

/** Record a sensitive action. Never throws: an audit failure must not break the request. */
export async function audit(
  req: Request,
  action: string,
  entity?: string,
  entityId?: string,
  meta: Record<string, unknown> = {},
): Promise<void> {
  try {
    await (req.app.locals.db as DB).insert(auditLog).values({
      actorId: req.user?.id ?? null,
      action,
      entity: entity ?? null,
      entityId: entityId ?? null,
      meta,
      ip: req.ip ?? null,
    });
  } catch (e) {
    console.error('audit failed', action, e);
  }
}
