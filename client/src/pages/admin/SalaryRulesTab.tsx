import { useEffect, useState } from 'react';
import { useSalaryRules, useSaveSalaryRule } from '../../api/analytics';
import { Card } from '../../components/dashboard/widgets';

const POOL_ROWS = ['default', 'marketing', 'community', 'support', 'it'] as const;
interface Rule { targetPoints: number; pointValue: number; baseAmount: number; poolBudget: number | null }
const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm disabled:bg-gray-50';
const num = (v: unknown, d = 0) => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) ? d : n; };

/** GET /api/salary/rules comes from S19; accept an array of rows, {rules:[…]}, or {default, pools:[…]|{…}} and key everything by pool. */
export function rulesByPool(data: unknown): Record<string, Rule> {
  const out: Record<string, Rule> = {};
  const add = (pool: unknown, r: any) => {
    if (!r || typeof r !== 'object') return;
    out[pool === null || pool === undefined || pool === '' ? 'default' : String(pool)] = {
      targetPoints: num(r.targetPoints, 36), pointValue: num(r.pointValue), baseAmount: num(r.baseAmount), poolBudget: r.poolBudget === null || r.poolBudget === undefined || r.poolBudget === '' ? null : num(r.poolBudget),
    };
  };
  const d = data as any;
  const list: any[] | null = Array.isArray(d) ? d : Array.isArray(d?.rules) ? d.rules : null;
  if (list) for (const r of list) add(r?.pool, r);
  else if (d && typeof d === 'object') {
    if (d.default) add('default', d.default);
    const pools = d.pools ?? d.byPool;
    if (Array.isArray(pools)) for (const r of pools) add(r?.pool, r);
    else if (pools && typeof pools === 'object') for (const [k, r] of Object.entries(pools)) add(k, r);
  }
  return out;
}

function RuleRow({ pool, rule, canEdit }: { pool: string; rule: Rule | undefined; canEdit: boolean }) {
  const save = useSaveSalaryRule();
  const start = () => ({ targetPoints: String(rule?.targetPoints ?? ''), pointValue: String(rule?.pointValue ?? ''), baseAmount: String(rule?.baseAmount ?? ''), poolBudget: rule?.poolBudget == null ? '' : String(rule.poolBudget) });
  const [f, setF] = useState(start);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setF(start()); setSaved(false); }, [JSON.stringify(rule)]); // eslint-disable-line react-hooks/exhaustive-deps
  const filled = f.targetPoints.trim() !== '' && f.pointValue.trim() !== '' && f.baseAmount.trim() !== '';

  return (
    <form className="grid gap-3 sm:grid-cols-5 sm:items-end" onSubmit={(e) => {
      e.preventDefault(); setSaved(false);
      const poolBudget = f.poolBudget.trim();
      save.mutate({ pool, rule: { targetPoints: Number(f.targetPoints), pointValue: Number(f.pointValue), baseAmount: Number(f.baseAmount), ...(poolBudget ? { poolBudget: Number(poolBudget) } : {}) } }, { onSuccess: () => setSaved(true) });
    }}>
      <div className="text-sm font-medium capitalize sm:pb-2">{pool === 'default' ? 'Default (every pool without its own rule)' : pool}</div>
      <label className="text-sm">Target points<input className={input} inputMode="numeric" disabled={!canEdit} value={f.targetPoints} onChange={(e) => setF({ ...f, targetPoints: e.target.value })} /></label>
      <label className="text-sm">Point value (Tk)<input className={input} inputMode="decimal" disabled={!canEdit} value={f.pointValue} onChange={(e) => setF({ ...f, pointValue: e.target.value })} /></label>
      <label className="text-sm">Base (Tk)<input className={input} inputMode="decimal" disabled={!canEdit} value={f.baseAmount} onChange={(e) => setF({ ...f, baseAmount: e.target.value })} /></label>
      <label className="text-sm">Pool budget (Tk, optional)<input className={input} inputMode="decimal" disabled={!canEdit} value={f.poolBudget} onChange={(e) => setF({ ...f, poolBudget: e.target.value })} /></label>
      {canEdit && (
        <div className="flex items-center gap-3 sm:col-span-5">
          <button type="submit" disabled={!filled || save.isPending} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Save {pool}</button>
          {saved && <span role="status" className="text-sm text-emerald-700">Saved.</span>}
          {save.error && <span role="alert" className="text-sm text-red-600">{save.error.message}</span>}
        </div>
      )}
    </form>
  );
}

/** Settings → Salary rules (S19 API). Only settings:edit roles can save; others see the values read-only. */
export default function SalaryRulesTab({ canEdit }: { canEdit: boolean }) {
  const q = useSalaryRules();
  if (q.isLoading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (q.error) return <p role="alert" className="text-sm text-red-600">{q.error.message}</p>;
  const rules = rulesByPool(q.data);
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">Base is paid only when the intern reaches the target points; every verified point pays the point value. A pool without its own rule uses the default.</p>
      {POOL_ROWS.map((pool) => (
        <Card key={pool}><RuleRow pool={pool} rule={rules[pool] ?? (pool === 'default' ? undefined : rules.default)} canEdit={canEdit} /></Card>
      ))}
    </div>
  );
}
