import { useMeRole } from '../../api/approvals';
import PowLogger from '../../components/PowLogger';
import PowReview from '../../components/PowReview';
import { can } from '../../../../shared/permissions';
import type { Role } from '../../../../shared/roles';

/** /it/pow — cio / ht log their POW; whoever holds pow:review (cio) also gets the review panel. */
export default function ItPowPage() {
  const me = useMeRole().data;
  return (
    <>
      <PowLogger />
      {me && can(me.role as Role, 'pow:review') && <PowReview />}
    </>
  );
}
