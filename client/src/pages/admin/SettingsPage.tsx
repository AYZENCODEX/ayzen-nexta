import { useEffect, useState } from 'react';
import { useSaveSetting, useSettings, type SettingItem } from '../../api/analytics';
import { Card } from '../../components/dashboard/widgets';
import SalaryRulesTab from './SalaryRulesTab';

interface Field { path?: string; label: string; step?: number }
/** One form per registered key (server/lib/settings.ts SETTINGS). Add the key here when you add it there. */
const FORMS: Record<string, Field[]> = {
  daily_msg_target: [{ label: 'Messages per intern per day' }],
  report_cutoff_hour: [{ label: 'Hour (0–23, Dhaka time)' }],
  manager_targets: [{ path: 'msgsPerDay', label: 'Messages per day' }, { path: 'daysPerSale', label: 'Days per sale' }, { path: 'salesPerMonth', label: 'Sales per month' }],
  revenue_targets: [{ path: 'mrrUsd', label: 'MRR target (USD)', step: 0.01 }, { path: 'arpuUsd', label: 'ARPU target (USD)', step: 0.01 }, { path: 'monthlyUsersTarget', label: 'Paying users per month' }],
  plan_prices: [{ path: '1m', label: '1 month (USD)', step: 0.01 }, { path: '6m', label: '6 months (USD)', step: 0.01 }, { path: '6m_discount', label: '6 months, discounted (USD)', step: 0.01 }],
};
const TABS = [{ id: 'general', label: 'General' }, { id: 'targets', label: 'Targets' }, { id: 'prices', label: 'Prices' }, { id: 'salary', label: 'Salary rules' }] as const;
type TabId = (typeof TABS)[number]['id'];
const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm disabled:bg-gray-50';
const show = (v: unknown) => (v !== null && typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${String(x)}`).join(' · ') : String(v));
const read = (value: unknown, path?: string) => String(path ? (value as Record<string, unknown>)[path] ?? '' : value ?? '');

function SettingForm({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const fields = FORMS[item.key];
  const save = useSaveSetting();
  const start = () => Object.fromEntries((fields ?? []).map((f) => [f.path ?? '', read(item.value, f.path)]));
  const [vals, setVals] = useState<Record<string, string>>(start);
  const [saved, setSaved] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => { setVals(start()); }, [JSON.stringify(item.value)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!fields) return null;

  return (
    <Card title={item.label}>
      <form onSubmit={(e) => {
        e.preventDefault(); setSaved(false); setLocal(null);
        const nums = fields.map((f) => [f.path ?? '', vals[f.path ?? '']?.trim() ?? ''] as const);
        if (nums.some(([, v]) => v === '' || !Number.isFinite(Number(v)))) return setLocal('Fill every field with a number.');
        const value = fields[0]!.path === undefined ? Number(nums[0]![1]) : Object.fromEntries(fields.map((f) => [f.path!, Number(vals[f.path!])]));
        save.mutate({ key: item.key, value }, { onSuccess: () => setSaved(true) });
      }}>
        <p className="mb-3 text-sm text-gray-600">{item.hint}</p>
        <div className="grid max-w-2xl gap-3 sm:grid-cols-3">
          {fields.map((f) => (
            <label key={f.path ?? 'v'} className="text-sm">{f.label}
              <input className={input} inputMode="decimal" step={f.step} disabled={!canEdit} value={vals[f.path ?? ''] ?? ''} onChange={(e) => setVals({ ...vals, [f.path ?? '']: e.target.value })} />
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-gray-500">
          Default: {show(item.default)}{item.isDefault ? ' (in use)' : ''}
          {item.updatedAt && ` · last changed by ${item.updatedBy ?? 'unknown'} on ${new Date(item.updatedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' })}`}
        </p>
        {canEdit && (
          <div className="mt-3 flex items-center gap-3">
            <button type="submit" disabled={save.isPending} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Save</button>
            {saved && <span role="status" className="text-sm text-emerald-700">Saved.</span>}
            {(local || save.error) && <span role="alert" className="text-sm text-red-600">{local ?? save.error?.message}</span>}
          </div>
        )}
      </form>
    </Card>
  );
}

/** /admin/settings — General · Targets · Prices · Salary rules. Everyone with analytics:read can look; only settings:edit can save. */
export default function SettingsPage() {
  const q = useSettings();
  const [tab, setTab] = useState<TabId>('general');
  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Could not load.'}</p>;
  const { canEdit, items } = q.data;

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Settings</h1>
      {!canEdit && <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800 ring-1 ring-amber-200">You can view the settings; only the CEO and the President can change them.</p>}
      <div role="tablist" className="flex gap-1 border-b">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.id ? 'border-emerald-600 font-medium text-emerald-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" className="space-y-3">
        {tab === 'salary' ? <SalaryRulesTab canEdit={canEdit} /> : items.filter((i) => i.group === tab).map((i) => <SettingForm key={i.key} item={i} canEdit={canEdit} />)}
      </div>
    </div>
  );
}
