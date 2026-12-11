// shared/profile.ts — intern profile / KYC rules. Pure: used by the server (routes/profile.ts) AND the client.
import { ADMIN_GROUP, type Role } from './roles';
import { dhakaDay } from './time';

export const OCCUPATIONS = ['student', 'job', 'other'] as const;
export type Occupation = (typeof OCCUPATIONS)[number];

export const INSTITUTION_KINDS = ['school', 'college', 'university', 'other'] as const;
export type InstitutionKind = (typeof INSTITUTION_KINDS)[number];

export const ADULT_AGE = 18;

/** Every field a profile can be required to have. Used as keys of `missing[]`. */
export type ProfileField =
  | 'fullName' | 'phone' | 'area' | 'occupation'
  | 'educationLevel' | 'institution' | 'institutionKind'
  | 'guardianName' | 'guardianPhone' | 'guardianConsent';

/** Whatever a profile row (or a form draft) holds. Everything may be missing. */
export type ProfileLike = {
  fullName?: string | null;
  phone?: string | null;
  area?: string | null;
  occupation?: string | null;
  educationLevel?: string | null;
  institution?: string | null;
  institutionKind?: string | null;
  dateOfBirth?: string | null; // 'YYYY-MM-DD'
  guardianName?: string | null;
  guardianPhone?: string | null;
  guardianConsent?: boolean | null;
};

export type Completeness = { pct: number; missing: ProfileField[] };

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written 'YYYY-MM-DD' (rejects 2012-02-30, 2012-13-01, ...). */
export function isValidDay(day: unknown): day is string {
  if (typeof day !== 'string') return false;
  const m = DAY_RE.exec(day);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Whole years between `dob` and `today` (both 'YYYY-MM-DD'). null when dob is missing/invalid or in the future. */
export function ageOn(dob: string | null | undefined, today: string = dhakaDay()): number | null {
  if (!isValidDay(dob) || !isValidDay(today) || dob > today) return null;
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1; // birthday not reached yet this year
  return age;
}

/** Under 18 on `today`. Unknown / invalid date of birth -> false (we cannot call someone a minor without a date). */
export function isMinor(dob: string | null | undefined, today: string = dhakaDay()): boolean {
  const age = ageOn(dob, today);
  return age !== null && age < ADULT_AGE;
}

const hasText = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;

/**
 * The fields THIS profile must have to count as complete.
 * Always: fullName, phone, area, occupation. Students add education fields. Under-18 adds guardian fields.
 */
export function requiredFields(profile: ProfileLike, today: string = dhakaDay()): ProfileField[] {
  const req: ProfileField[] = ['fullName', 'phone', 'area', 'occupation'];
  if (profile.occupation === 'student') req.push('educationLevel', 'institution', 'institutionKind');
  if (isMinor(profile.dateOfBirth, today)) req.push('guardianName', 'guardianPhone', 'guardianConsent');
  return req;
}

function isFilled(profile: ProfileLike, field: ProfileField): boolean {
  switch (field) {
    case 'guardianConsent':
      return profile.guardianConsent === true; // consent must be an explicit yes
    case 'occupation':
      return (OCCUPATIONS as readonly string[]).includes(profile.occupation ?? '');
    case 'institutionKind':
      return (INSTITUTION_KINDS as readonly string[]).includes(profile.institutionKind ?? '');
    default:
      return hasText(profile[field]);
  }
}

/** `pct` = share of required fields filled (0–100, rounded). `missing` keeps the order of `requiredFields`. */
export function profileCompleteness(profile: ProfileLike, today: string = dhakaDay()): Completeness {
  const required = requiredFields(profile, today);
  const missing = required.filter((f) => !isFilled(profile, f));
  const pct = Math.round(((required.length - missing.length) / required.length) * 100);
  return { pct, missing };
}

/** Human labels for `missing[]` (UI). */
export const PROFILE_FIELD_LABEL: Record<ProfileField, string> = {
  fullName: 'Full name',
  phone: 'Phone',
  area: 'Area (where you live)',
  occupation: 'Occupation',
  educationLevel: 'Class / year',
  institution: 'School / college name',
  institutionKind: 'Institution type',
  guardianName: 'Guardian name',
  guardianPhone: 'Guardian phone',
  guardianConsent: 'Guardian consent',
};

// ---------- KYC visibility ----------
export type KycViewer = { id: string; role: Role };
export type KycTarget = { id: string; reportsToId: string | null };

/**
 * Full profile: the owner, the target's DIRECT manager (`reportsToId`), HR, and the admin group.
 * Everyone else only gets `{ fullName, role }`.
 * Scope (who may ask at all) is a separate check done by the route — this is only "how much do they see".
 */
export function canSeeKyc(viewer: KycViewer, target: KycTarget): boolean {
  if (viewer.id === target.id) return true;
  if (target.reportsToId !== null && viewer.id === target.reportsToId) return true;
  if (viewer.role === 'hr') return true;
  return ADMIN_GROUP.includes(viewer.role);
}
