import { Router } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';
import { can } from '../../shared/permissions';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { getSetting, listSettings, parseSetting, setSetting } from '../lib/settings';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const keyParam = z.string().min(1).max(60);

/** Editable settings registry. Mounted at /api/settings. */
export function settingsRouter(db: DB) {
  const r = Router();

  // GET /api/settings -> { canEdit, items: [{ key, group, label, hint, value, default, isDefault, updatedAt, updatedBy }] }
  r.get('/', requireAuth, requirePerm('analytics:read'), asyncHandler(async (req, res) => {
    res.json({ canEdit: can(req.user!.role, 'settings:edit'), items: await listSettings(db) });
  }));

  // PUT /api/settings/:key  body { value } — validated by the registry; audit settings.update
  r.put('/:key', requireAuth, requirePerm('settings:edit'), asyncHandler(async (req, res) => {
    const key = keyParam.parse(req.params.key);
    const body = req.body as unknown;
    if (!body || typeof body !== 'object' || !('value' in body)) throw new DomainError('bad_request', 'Body must be {"value": …}');
    const value = parseSetting(key, (body as { value: unknown }).value);
    const before = await getSetting<unknown>(db, key, null);
    await setSetting(db, key, value, req.user!.id);
    await audit(req, 'settings.update', 'app_settings', key, { from: before, to: value });
    const item = (await listSettings(db)).find((i) => i.key === key);
    res.json(item);
  }));

  return r;
}
