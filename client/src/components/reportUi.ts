// Small helpers shared by the report screens (intern form, review queue, drawer).
import type { DailyReport, RedActivity, ReportStatus } from '../api';
import { statusLabel, type Tone } from './leadUi';

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  draft: 'Draft', submitted: 'Submitted', returned: 'Returned',
  manager_approved: 'Manager approved', hr_reviewed: 'HR reviewed',
};

export function reportStatusTone(s: ReportStatus): Tone {
  if (s === 'hr_reviewed') return 'green';
  if (s === 'manager_approved') return 'blue';
  if (s === 'submitted') return 'indigo';
  if (s === 'returned') return 'red';
  return 'gray';
}

/** Editable by the intern: only a draft or a returned report. */
export const isEditableReport = (s: ReportStatus) => s === 'draft' || s === 'returned';

/**
 * Who returned the report and what they wrote. A manager decision clears the HR fields, so any HR
 * timestamp on a returned report means HR was the last reviewer.
 */
export function returnNote(r: Pick<DailyReport, 'status' | 'managerNote' | 'hrNote' | 'hrAt'>): { by: 'HR' | 'Manager'; note: string } | null {
  if (r.status !== 'returned') return null;
  if (r.hrAt) return r.hrNote ? { by: 'HR', note: r.hrNote } : null;
  return r.managerNote ? { by: 'Manager', note: r.managerNote } : null;
}

/** One line per red move: the starting text of the "why red" box. */
export function redReasonsDraft(acts: RedActivity[]): string {
  return acts
    .map((a) => `${a.username ?? 'lead'}: ${statusLabel(a.to)}${a.reason ? ` — ${a.reason}` : ''}`)
    .join('\n');
}

export const fmtDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
