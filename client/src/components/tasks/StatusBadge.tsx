import type { TaskStatus } from '../../../../shared/tasks';
import { Badge } from '../ui';
import { STATUS_LABEL, statusTone } from './taskUi';

export default function StatusBadge({ status }: { status: TaskStatus }) {
  return <Badge tone={statusTone(status)}>{STATUS_LABEL[status]}</Badge>;
}
