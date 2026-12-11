import { useAdminDashboard } from '../../api/dashboardAdmin';
import { BlockGrid } from '../../components/DashboardBlocks';

/** /admin — the blocks of my role, as cards. */
export default function AdminDashboardPage() {
  const q = useAdminDashboard();
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Dashboard</h1>
      {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {q.error && <p role="alert" className="text-sm text-red-600">{q.error.message}</p>}
      {q.data && <BlockGrid blocks={q.data.blocks} />}
    </div>
  );
}
