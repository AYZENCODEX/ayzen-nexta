import { useMeRole } from '../../api/approvals';
import PowLogger from '../../components/PowLogger';
import PowReview from '../../components/PowReview';
import { can } from '../../../../shared/permissions';
import type { Role } from '../../../../shared/roles';

/** /admin/pow — review list, summary and variance chips for reviewers (pow:review); everyone with pow:log can log their own POW. */
export default function AdminPowPage() {
  const me = useMeRole().data;
  if (!me) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  const role = me.role as Role;
  const canReview = can(role, 'pow:review');
  const canLog = can(role, 'pow:log');
  if (!canReview && !canLog) return <p className="p-4 text-sm text-gray-500">Nothing to show for your role.</p>;
  return (
    <>
      {canReview && <PowReview />}
      {canLog && <PowLogger />}
    </>
  );
}
