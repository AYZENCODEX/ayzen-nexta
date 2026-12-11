// server/lib/powNotify.ts — S27. Tell the person who logged the POW when it was reviewed or rejected.
// Called AFTER the review transaction committed; never throws. No alert/fire actions here (S30).
import type { DB } from '../../db/types';
import { powPath } from '../../shared/pow';
import type { Role } from '../../shared/roles';
import { notify, type NotifyPayload } from './notify';

export const powReviewedMsg = (log: { title: string }, role: Role): NotifyPayload => ({
  kind: 'pow.reviewed', title: `POW reviewed: ${log.title}`, link: powPath(role),
});
export const powRejectedMsg = (log: { title: string }, role: Role, note: string): NotifyPayload => ({
  kind: 'pow.rejected', title: `POW rejected: ${log.title}`, body: note, link: powPath(role),
});

export async function onPowReviewed(db: DB, e: { log: { title: string }; subject: { id: string; role: Role }; decision: 'reviewed' | 'rejected'; note: string | null }) {
  try {
    await notify(db, e.subject.id, e.decision === 'rejected' ? powRejectedMsg(e.log, e.subject.role, e.note ?? '') : powReviewedMsg(e.log, e.subject.role));
  } catch (err) {
    console.error('[notify] pow.review failed:', err instanceof Error ? err.message : err);
  }
}
