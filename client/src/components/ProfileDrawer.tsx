import type { ReactNode } from 'react';
import { PROFILE_FIELD_LABEL } from '../../../shared/profile';
import { isFullProfileView, useProfileOf, type UserRow } from '../api';
import { Badge, Button, Drawer, EmptyState, Spinner } from './ui';
import { errMessage, roleLabel, roleTone } from './userUi';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt className="text-xs text-slate-500">{label}</dt>
    <dd className="text-sm text-slate-900 break-words">{children || '—'}</dd>
  </div>
);

/** Read-only KYC drawer for HR / managers (opened from the "Profile" button in UsersTable). */
export default function ProfileDrawer({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  return (
    <Drawer open={!!user} onClose={onClose} side="right" title="Profile">
      {user && <Body key={user.id} user={user} onClose={onClose} />}
    </Drawer>
  );
}

function Body({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const q = useProfileOf(user.id);
  return (
    <div className="space-y-4 p-4">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold break-all">{user.username}</h2>
        <Badge tone={roleTone(user.role)}>{roleLabel(user.role)}</Badge>
      </header>

      {q.isLoading ? (
        <div className="grid place-items-center py-6"><Spinner /></div>
      ) : q.isError || !q.data ? (
        <EmptyState title="Could not load the profile" hint={errMessage(q.error)} />
      ) : !isFullProfileView(q.data) ? (
        <div className="space-y-3">
          <dl className="space-y-3"><Row label="Full name">{q.data.fullName}</Row></dl>
          <p className="rounded-md bg-slate-50 p-3 text-xs text-slate-600">
            Limited view: only the owner, their direct manager, HR and the admin group can see the full profile.
          </p>
        </div>
      ) : (
        <>
          <section aria-label="Completeness" className="space-y-1">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-700">Completeness</span>
              <span className="font-semibold">{q.data.completeness.pct}%</span>
            </div>
            <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={q.data.completeness.pct}
              aria-label="Profile completeness" className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full ${q.data.completeness.pct === 100 ? 'bg-green-500' : 'bg-indigo-500'}`}
                style={{ width: `${q.data.completeness.pct}%` }} />
            </div>
            {q.data.completeness.missing.length > 0 && (
              <p className="text-xs text-amber-700">
                Missing: {q.data.completeness.missing.map((m) => PROFILE_FIELD_LABEL[m]).join(', ')}
              </p>
            )}
          </section>

          <dl className="space-y-3">
            <Row label="Full name">{q.data.profile.fullName}</Row>
            <Row label="Phone">{q.data.profile.phone}</Row>
            <Row label="Area">{q.data.profile.area}</Row>
            <Row label="Occupation">{q.data.profile.occupation}</Row>
            <Row label="Date of birth">{q.data.profile.dateOfBirth}</Row>
            <Row label="Class / year">{q.data.profile.educationLevel}</Row>
            <Row label="Institution">
              {[q.data.profile.institution, q.data.profile.institutionKind && `(${q.data.profile.institutionKind})`]
                .filter(Boolean).join(' ')}
            </Row>
            {q.data.isMinor && (
              <>
                <Row label="Guardian">{q.data.profile.guardianName}</Row>
                <Row label="Guardian phone">{q.data.profile.guardianPhone}</Row>
                <Row label="Guardian consent">{q.data.profile.guardianConsent ? 'Yes' : 'Not given'}</Row>
              </>
            )}
            <Row label="Joined">{q.data.profile.joinedOn}</Row>
          </dl>
        </>
      )}
      <Button variant="secondary" onClick={onClose} className="w-full">Close</Button>
    </div>
  );
}
