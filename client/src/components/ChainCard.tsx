import { useQuery } from '@tanstack/react-query';
import { api, qs, type ChainItem } from '../api';
import { Badge, Card, EmptyState, Spinner } from './ui';
import { errMessage, roleLabel, roleTone } from './userUi';

/** Vertical "My chain": self at the top, then each boss up to the top of the tree. `userId` omitted = me. */
export default function ChainCard({ userId, title = 'My chain' }: { userId?: string; title?: string }) {
  const q = useQuery({
    queryKey: ['chain', userId ?? 'me'],
    queryFn: () => api<ChainItem[]>(`/hierarchy/chain${qs({ userId })}`),
  });
  return (
    <Card title={title}>
      {q.isLoading ? (
        <div className="grid place-items-center py-4"><Spinner /></div>
      ) : q.isError ? (
        <EmptyState title="Could not load the chain" hint={errMessage(q.error)} />
      ) : (
        <ol className="flex flex-col items-start">
          {q.data!.map((c, i) => (
            <li key={c.id} className="flex flex-col items-start">
              {i > 0 && <span aria-hidden className="ml-3 py-0.5 text-xs text-slate-400">↓ reports to</span>}
              <span className={`flex items-center gap-2 rounded-md px-2 py-1 ${i === 0 ? 'bg-indigo-50 ring-1 ring-indigo-200' : ''}`}>
                <span className="text-sm font-medium">{c.username}</span>
                <Badge tone={roleTone(c.role)}>{roleLabel(c.role)}</Badge>
                {i === 0 && <span className="text-xs text-indigo-600">{userId ? 'selected' : 'you'}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
