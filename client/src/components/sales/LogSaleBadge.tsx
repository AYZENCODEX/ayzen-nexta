import { useUnloggedSales } from '../../api/sales';

/** Ids of this intern's sold leads that have no sale yet. */
export function useUnloggedLeadIds(): Set<string> {
  const q = useUnloggedSales();
  return new Set((q.data?.items ?? []).map((i) => i.leadId));
}

/** "Log sale" badge for a `sold` row; renders nothing once the sale is logged. */
export function LogSaleBadge({ leadId, unlogged, onClick }: { leadId: string; unlogged: Set<string>; onClick: () => void }) {
  if (!unlogged.has(leadId)) return null;
  return (
    <button type="button" onClick={onClick} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-200">
      Log sale
    </button>
  );
}
