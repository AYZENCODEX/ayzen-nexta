// S11 — read-only activity timeline for one lead, opened from a row in My Users.
import { useMyLeadActivities } from '../api';
import { statusLabel, statusTone } from './leadUi';
import { errMessage } from './userUi';
import { Badge, Drawer, EmptyState, Spinner } from './ui';

export default function LeadActivityDrawer({ leadId, label, onClose }: {
  leadId: string | null; label: string; onClose: () => void;
}) {
  return (
    <Drawer open={!!leadId} onClose={onClose} side="right" title="Activity">
      {leadId && <Body leadId={leadId} label={label} />}
    </Drawer>
  );
}

function Body({ leadId, label }: { leadId: string; label: string }) {
  const q = useMyLeadActivities(leadId);
  return (
    <div className="space-y-4 p-4">
      <h2 className="break-all text-lg font-semibold">{label}</h2>
      {q.isLoading ? (
        <div className="grid place-items-center py-6"><Spinner /></div>
      ) : q.isError ? (
        <EmptyState title="Could not load activity" hint={errMessage(q.error)} />
      ) : !q.data || q.data.length === 0 ? (
        <EmptyState title="No activity yet" hint="Nothing has been recorded for this user." />
      ) : (
        <ol className="space-y-3">
          {[...q.data].reverse().map((a, i) => (
            <li key={i} className="rounded-md border border-slate-100 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm">
                  {a.fromStatus && <span className="text-slate-500">{statusLabel(a.fromStatus)} →</span>}
                  <Badge tone={statusTone(a.toStatus)}>{statusLabel(a.toStatus)}</Badge>
                </div>
                <span className={`text-xs font-medium ${a.dotDelta < 0 ? 'text-red-600' : 'text-green-700'}`}>
                  {a.dotDelta > 0 ? '+' : ''}{a.dotDelta} dot
                </span>
              </div>
              {a.redReason && <p className="mt-1 text-xs text-red-700">Reason: {a.redReason}</p>}
              {a.note && <p className="mt-1 text-xs text-slate-600">{a.note}</p>}
              <p className="mt-1 text-xs text-slate-400">{new Date(a.createdAt).toLocaleString()}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
