import { useAuth } from '../auth';
import ChainCard from '../components/ChainCard';
import HierarchyTree, { InternCapacity } from '../components/HierarchyTree';
import { Button, Card, EmptyState, Spinner } from '../components/ui';
import { errMessage } from '../components/userUi';
import { useTree } from '../api';

/** /manager/hierarchy, /hr/hierarchy, /admin/hierarchy, /cm/team */
export default function HierarchyPage({ title = 'Hierarchy' }: { title?: string }) {
  const { me } = useAuth();
  const q = useTree();
  if (!me) return null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">{title}</h1>
        {me.user.role === 'manager' && <InternCapacity />}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title="Who reports to whom">
            {q.isLoading ? (
              <div className="grid place-items-center py-8"><Spinner /></div>
            ) : q.isError ? (
              <EmptyState title="Could not load the tree" hint={errMessage(q.error)}
                action={<Button variant="secondary" onClick={() => void q.refetch()}>Retry</Button>} />
            ) : q.data!.roots.length === 0 ? (
              <EmptyState title="Nothing to show yet" />
            ) : (
              <HierarchyTree roots={q.data!.roots} meId={me.user.id} />
            )}
          </Card>
        </div>
        <ChainCard />
      </div>
    </div>
  );
}
