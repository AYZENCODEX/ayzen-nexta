import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  INSTITUTION_KINDS, OCCUPATIONS, PROFILE_FIELD_LABEL, isMinor, profileCompleteness,
  type Completeness, type InstitutionKind, type Occupation,
} from '../../../shared/profile';
import { dhakaDay } from '../../../shared/time';
import { ApiError, api, useMyProfile, type Profile } from '../api';
import ChainCard from '../components/ChainCard';
import { Button, Card, EmptyState, Input, Select, Spinner, useToast } from '../components/ui';
import { errMessage } from '../components/userUi';

type Form = {
  fullName: string; phone: string; area: string; occupation: Occupation | '';
  educationLevel: string; institution: string; institutionKind: InstitutionKind | '';
  dateOfBirth: string; guardianName: string; guardianPhone: string; guardianConsent: boolean;
};

const toForm = (p: Profile): Form => ({
  fullName: p.fullName ?? '', phone: p.phone ?? '', area: p.area ?? '',
  occupation: (OCCUPATIONS as readonly string[]).includes(p.occupation ?? '') ? (p.occupation as Occupation) : '',
  educationLevel: p.educationLevel ?? '', institution: p.institution ?? '',
  institutionKind: (INSTITUTION_KINDS as readonly string[]).includes(p.institutionKind ?? '') ? (p.institutionKind as InstitutionKind) : '',
  dateOfBirth: p.dateOfBirth ?? '', guardianName: p.guardianName ?? '', guardianPhone: p.guardianPhone ?? '',
  guardianConsent: p.guardianConsent,
});

/** '' -> null so the server stores nothing instead of an empty string. */
const nn = (v: string) => (v.trim() === '' ? null : v.trim());

type TabId = 'basic' | 'education' | 'guardian' | 'chain';

export default function ProfilePage() {
  const q = useMyProfile();
  const [tab, setTab] = useState<TabId>('basic'); // lives here so it survives the re-init after a save
  if (q.isLoading) return <div className="grid place-items-center py-10"><Spinner /></div>;
  if (q.isError || !q.data) {
    return (
      <EmptyState title="Could not load your profile" hint={errMessage(q.error)}
        action={<Button variant="secondary" onClick={() => void q.refetch()}>Retry</Button>} />
    );
  }
  // key = last save, so the form re-initialises from the server after every successful save
  return (
    <ProfileForm
      key={q.data.profile.updatedAt ?? 'new'} initial={toForm(q.data.profile)} saved={q.data.completeness}
      tab={tab} setTab={setTab}
    />
  );
}

function ProfileForm({ initial, saved, tab, setTab }: {
  initial: Form; saved: Completeness; tab: TabId; setTab: (t: TabId) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Form>(initial);
  const [error, setError] = useState('');

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const minor = isMinor(form.dateOfBirth || null, dhakaDay());
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const activeTab: TabId = tab === 'guardian' && !minor ? 'basic' : tab;

  const save = useMutation({
    mutationFn: () => {
      // the server needs these four to save at all; say so in plain words instead of a validation dump
      if (form.fullName.trim().length < 2) throw new Error('Enter your full name (Basic tab)');
      if (!form.phone.trim()) throw new Error('Enter your phone number (Basic tab)');
      if (!form.area.trim()) throw new Error('Enter the area where you live (Basic tab)');
      if (!form.occupation) throw new Error('Choose your occupation (Basic tab)');
      return api('/profile/me', {
        method: 'PUT',
        body: {
          fullName: form.fullName.trim(), phone: form.phone.trim(), area: form.area.trim(),
          occupation: form.occupation,
          educationLevel: nn(form.educationLevel), institution: nn(form.institution),
          institutionKind: form.institutionKind || null,
          dateOfBirth: nn(form.dateOfBirth),
          guardianName: nn(form.guardianName), guardianPhone: nn(form.guardianPhone),
          guardianConsent: form.guardianConsent,
        },
      });
    },
    onSuccess: () => {
      setError('');
      toast('Profile saved', 'success');
      void qc.invalidateQueries({ queryKey: ['profile'] });
      void qc.invalidateQueries({ queryKey: ['users'] }); // the people list shows full names
    },
    onError: (e) => setError(e instanceof Error && !(e instanceof ApiError) ? e.message : errMessage(e)),
  });

  // what the bar shows is what the SERVER computed for the saved profile
  const { pct, missing } = saved;
  const draft = profileCompleteness(form, dhakaDay());

  const tabs: { id: TabId; label: string }[] = [
    { id: 'basic', label: 'Basic' },
    { id: 'education', label: 'Education' },
    ...(minor ? [{ id: 'guardian' as const, label: 'Guardian' }] : []),
    { id: 'chain', label: 'My chain' },
  ];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">My profile</h1>

      <Card>
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-slate-700">Profile completeness</span>
          <span className="font-semibold">{pct}%</span>
        </div>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Profile completeness"
          className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
          <div className={`h-full ${pct === 100 ? 'bg-green-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
        </div>
        {missing.length > 0 ? (
          <div className="mt-3 text-sm text-slate-600">
            <p className="font-medium text-slate-700">Still needed:</p>
            <ul className="mt-1 list-disc pl-5">
              {missing.map((m) => <li key={m}>{PROFILE_FIELD_LABEL[m]}</li>)}
            </ul>
          </div>
        ) : (
          <p className="mt-3 text-sm text-green-700">Your profile is complete.</p>
        )}
        {dirty && (
          <p className="mt-3 text-xs text-amber-700">
            Unsaved changes{draft.pct !== pct ? ` — saving would make it ${draft.pct}%` : ''}.
          </p>
        )}
      </Card>

      <div role="tablist" aria-label="Profile sections" className="flex gap-1 border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.id} role="tab" type="button" id={`tab-${t.id}`} aria-selected={activeTab === t.id} aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              activeTab === t.id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'basic' && (
          <Card>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Full name" value={form.fullName} maxLength={80} onChange={(e) => set('fullName', e.target.value)} />
              <Input label="Phone" inputMode="tel" placeholder="01XXXXXXXXX" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
              <Input label="Area (where you live)" value={form.area} maxLength={120} onChange={(e) => set('area', e.target.value)} />
              <Select label="Occupation" value={form.occupation} onChange={(e) => set('occupation', e.target.value as Occupation | '')}>
                <option value="">Select…</option>
                <option value="student">Student</option>
                <option value="job">Job</option>
                <option value="other">Other</option>
              </Select>
              <Input label="Date of birth" type="date" max={dhakaDay()} value={form.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} />
            </div>
            <p className="mt-3 text-xs text-slate-500">We do not collect NID or ID photos.</p>
          </Card>
        )}

        {activeTab === 'education' && (
          <Card>
            {form.occupation !== 'student' && (
              <p className="mb-3 text-sm text-slate-600">Only required if your occupation is “Student”.</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Class / year" placeholder="e.g. Class 10, HSC 1st year" value={form.educationLevel} maxLength={60}
                onChange={(e) => set('educationLevel', e.target.value)} />
              <Select label="Institution type" value={form.institutionKind} onChange={(e) => set('institutionKind', e.target.value as InstitutionKind | '')}>
                <option value="">Select…</option>
                <option value="school">School</option>
                <option value="college">College</option>
                <option value="university">University</option>
                <option value="other">Other</option>
              </Select>
              <div className="sm:col-span-2">
                <Input label="School / college name" value={form.institution} maxLength={120} onChange={(e) => set('institution', e.target.value)} />
              </div>
            </div>
          </Card>
        )}

        {activeTab === 'guardian' && minor && (
          <Card>
            <p className="mb-3 text-sm text-slate-600">You are under 18, so a guardian must be on file and agree before your profile counts as complete.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Guardian name" value={form.guardianName} maxLength={80} onChange={(e) => set('guardianName', e.target.value)} />
              <Input label="Guardian phone" inputMode="tel" placeholder="01XXXXXXXXX" value={form.guardianPhone}
                onChange={(e) => set('guardianPhone', e.target.value)} />
            </div>
            <label className="mt-3 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={form.guardianConsent} onChange={(e) => set('guardianConsent', e.target.checked)} />
              <span className="text-slate-700">My guardian knows about and agrees to my work with this team.</span>
            </label>
          </Card>
        )}

        {activeTab === 'chain' && <ChainCard />}
      </div>

      {activeTab !== 'chain' && (
        <div className="space-y-2">
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>Save profile</Button>
            {dirty && <Button variant="secondary" onClick={() => { setForm(initial); setError(''); }}>Discard changes</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
