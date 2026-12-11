import { useState } from 'react';
import { useSalaryRules, useSaveRule, type RuleItem } from '../../api/salary';

const LABEL: Record<string, string> = { default: 'Default (everyone)', marketing: 'Marketing', community: 'Community', support: 'Support', it: 'IT' };

function RuleRow({ item }: { item: RuleItem }) {
  const save = useSaveRule();
  const [target, setTarget] = useState(String(item.rule.targetPoints));
  const [value, setValue] = useState(item.rule.pointValue);
  const [base, setBase] = useState(item.rule.baseAmount);
  const [budget, setBudget] = useState(item.rule.poolBudget ?? '');
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
  const valid = Number.isInteger(num(target)) && num(target) >= 1 && num(value) >= 0 && num(base) >= 0 && (budget === '' || num(budget) >= 0);
  const input = 'w-28 rounded-md border px-2 py-1 text-sm';
  return (
    <tr className="border-t">
      <td className="px-3 py-2 font-medium">{LABEL[item.pool]}{!item.isOverride && <span className="ml-2 text-xs font-normal text-gray-500">uses default</span>}</td>
      <td className="px-3 py-2"><input aria-label={`${item.pool} target points`} className={input} inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} /></td>
      <td className="px-3 py-2"><input aria-label={`${item.pool} point value`} className={input} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></td>
      <td className="px-3 py-2"><input aria-label={`${item.pool} base`} className={input} inputMode="decimal" value={base} onChange={(e) => setBase(e.target.value)} /></td>
      <td className="px-3 py-2"><input aria-label={`${item.pool} pool budget`} className={input} inputMode="decimal" placeholder="no cap" value={budget} onChange={(e) => setBudget(e.target.value)} /></td>
      <td className="px-3 py-2">
        <button type="button" disabled={!valid || save.isPending}
          onClick={() => save.mutate({ pool: item.pool, rule: { targetPoints: num(target), pointValue: num(value), baseAmount: num(base), poolBudget: budget === '' ? null : num(budget) } })}
          className="rounded-md bg-emerald-600 px-3 py-1 text-sm text-white disabled:opacity-50">{save.isPending ? 'Saving…' : 'Save'}</button>
        {save.isSuccess && <span className="ml-2 text-xs text-emerald-700">Saved</span>}
        {save.error && <span role="alert" className="ml-2 text-xs text-red-600">{save.error.message}</span>}
      </td>
    </tr>
  );
}

/** "Salary rules" tab of /admin/settings. Saving needs `settings:edit` (the server enforces it; others get 403). */
export function SalaryRulesTab() {
  const { data, isLoading, error } = useSalaryRules();
  if (isLoading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (error || !data) return <p role="alert" className="text-sm text-red-600">{error?.message ?? 'Could not load rules'}</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-600">Amounts in Tk. A pool without its own rule uses the default; saving a pool creates its own rule.</p>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr>
            <th className="px-3 py-2">Pool</th><th className="px-3 py-2">Target points</th><th className="px-3 py-2">Point value</th><th className="px-3 py-2">Base</th><th className="px-3 py-2">Pool budget</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>{data.items.map((i) => <RuleRow key={`${i.pool}:${JSON.stringify(i.rule)}`} item={i} />)}</tbody>
        </table>
      </div>
    </div>
  );
}
