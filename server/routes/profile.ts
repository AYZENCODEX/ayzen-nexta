import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { chainUp, inScope } from '../../db/queries/hierarchy';
import { normalizePhone } from '../../db/queries/leads';
import { profiles, users } from '../../db/schema';
import type { DB } from '../../db/types';
import {
  INSTITUTION_KINDS, OCCUPATIONS, canSeeKyc, isMinor, isValidDay, profileCompleteness, type ProfileLike,
} from '../../shared/profile';
import { dhakaDay } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { getScope, requirePerm } from '../middleware/rbac';

// ---------- schemas ----------
/** Optional text: trimmed, '' -> null. */
const optText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const MIN_YEAR = 1900;

const putBody = z.strictObject({
  fullName: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(1).max(30),
  area: z.string().trim().min(1).max(120),
  occupation: z.enum(OCCUPATIONS),
  educationLevel: optText(60),
  institution: optText(120),
  institutionKind: z.enum(INSTITUTION_KINDS).nullish().transform((v) => v ?? null),
  dateOfBirth: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isValidDay(v), { message: 'Use a real date, YYYY-MM-DD' })
    .refine((v) => v === null || v <= dhakaDay(), { message: 'Date of birth cannot be in the future' })
    .refine((v) => v === null || Number(v.slice(0, 4)) >= MIN_YEAR, { message: 'Date of birth is too old' }),
  guardianName: optText(80),
  guardianPhone: optText(30),
  guardianConsent: z.boolean().nullish().transform((v) => v === true),
});
type PutBody = z.infer<typeof putBody>;

// ---------- shapes ----------
/** Profile fields we expose. Never `avatarUploadId` (avatars are not part of v1). */
const profileCols = {
  userId: profiles.userId,
  fullName: profiles.fullName,
  phone: profiles.phone,
  area: profiles.area,
  occupation: profiles.occupation,
  educationLevel: profiles.educationLevel,
  institution: profiles.institution,
  institutionKind: profiles.institutionKind,
  dateOfBirth: profiles.dateOfBirth,
  guardianName: profiles.guardianName,
  guardianPhone: profiles.guardianPhone,
  guardianConsent: profiles.guardianConsent,
  joinedOn: profiles.joinedOn,
  updatedAt: profiles.updatedAt,
};

export type ProfileDto = {
  userId: string;
  fullName: string | null; phone: string | null; area: string | null; occupation: string | null;
  educationLevel: string | null; institution: string | null; institutionKind: string | null;
  dateOfBirth: string | null;
  guardianName: string | null; guardianPhone: string | null; guardianConsent: boolean;
  joinedOn: string | null; updatedAt: Date | null;
};

async function loadProfile(db: DB, userId: string): Promise<ProfileDto> {
  const [row] = await db.select(profileCols).from(profiles).where(eq(profiles.userId, userId));
  // users created before a profile row existed (e.g. the first CEO) just look empty
  return row ?? {
    userId, fullName: null, phone: null, area: null, occupation: null, educationLevel: null, institution: null,
    institutionKind: null, dateOfBirth: null, guardianName: null, guardianPhone: null, guardianConsent: false,
    joinedOn: null, updatedAt: null,
  };
}

/** Full KYC view: profile + how complete it is + the reporting chain. */
async function fullView(db: DB, userId: string, role: string) {
  const profile = await loadProfile(db, userId);
  const today = dhakaDay();
  return {
    userId,
    role,
    profile,
    completeness: profileCompleteness(profile as ProfileLike, today),
    isMinor: isMinor(profile.dateOfBirth, today),
    chain: await chainUp(db, userId),
  };
}

const notFound = () => new DomainError('not_found', 'Not found');
const noStore = (res: Response) => void res.set('Cache-Control', 'no-store'); // personal data: never cache

function paramId(req: Request): string {
  const r = z.uuid().safeParse(String(req.params.userId));
  if (!r.success) throw notFound();
  return r.data;
}

/** E.164 or a 422 naming the field. */
function phoneOrFail(raw: string, label: string): string {
  const p = normalizePhone(raw); // BD default region
  if (!p) throw new DomainError('unprocessable', `${label} is not a valid phone number`);
  return p;
}

/**
 * Save a profile. The audit hook: an edit made by anyone other than the owner is audited
 * (v1 only has PUT /me, so it never fires today — it is here so a future "HR edits a profile" route cannot forget it).
 */
export async function saveProfile(req: Request, db: DB, targetUserId: string, body: PutBody): Promise<ProfileDto> {
  const values = {
    fullName: body.fullName,
    phone: phoneOrFail(body.phone, 'Phone'),
    area: body.area,
    occupation: body.occupation,
    educationLevel: body.educationLevel,
    institution: body.institution,
    institutionKind: body.institutionKind,
    dateOfBirth: body.dateOfBirth,
    guardianName: body.guardianName,
    guardianPhone: body.guardianPhone ? phoneOrFail(body.guardianPhone, 'Guardian phone') : null,
    guardianConsent: body.guardianConsent,
  };
  await db
    .insert(profiles)
    .values({ userId: targetUserId, ...values, joinedOn: dhakaDay() })
    .onConflictDoUpdate({ target: profiles.userId, set: { ...values, updatedAt: new Date() } });
  if (req.user!.id !== targetUserId) {
    // field names only — never write personal data into the audit log
    await audit(req, 'profile.update', 'profile', targetUserId, { fields: Object.keys(values) });
  }
  return loadProfile(db, targetUserId);
}

// ---------- router ----------
export function profileRouter(db: DB) {
  const r = Router();

  // GET /api/profile/me — anyone logged in
  r.get('/me', requireAuth, asyncHandler(async (req, res) => {
    noStore(res);
    res.json(await fullView(db, req.user!.id, req.user!.role));
  }));

  // PUT /api/profile/me — owner only (there is no way to edit someone else's profile in v1)
  r.put('/me', requireAuth, asyncHandler(async (req, res) => {
    const body = putBody.parse(req.body);
    noStore(res);
    res.json(await saveProfile(req, db, req.user!.id, body));
  }));

  /**
   * GET /api/profile/:userId — needs profile:read.
   * Owner / direct manager / HR / admin group (and in scope) -> full view.
   * Anyone else -> `{ fullName, role }` only. That includes people outside the caller's scope: the phase's
   * acceptance test has manager2 opening manager1's intern and getting the short view, not a 404.
   */
  r.get('/:userId', requireAuth, requirePerm('profile:read'), asyncHandler(async (req, res) => {
    const targetId = paramId(req);
    const [target] = await db
      .select({ id: users.id, role: users.role, reportsToId: users.reportsToId, fullName: profiles.fullName })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, targetId));
    if (!target) throw notFound();

    noStore(res);
    const me = req.user!;
    const scope = await getScope(req);
    const mayCompare = me.id === target.id || inScope(scope, target.id); // full view never leaks past scope
    if (mayCompare && canSeeKyc(me, target)) {
      return void res.json(await fullView(db, target.id, target.role));
    }
    res.json({ fullName: target.fullName ?? null, role: target.role });
  }));

  return r;
}
