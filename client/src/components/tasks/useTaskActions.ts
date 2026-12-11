// One place for task mutations: refresh every task query afterwards, toast the outcome.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api';
import {
  claimTaskRequest, progressTaskRequest, releaseTaskRequest, reviewTaskRequest, startTaskRequest, submitTaskRequest,
  type Task,
} from '../../api/tasks';
import { useToast } from '../ui';
import { errMessage } from '../userUi';

export function useTaskActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ['tasks'] });

  const run = <V,>(fn: (v: V) => Promise<{ task: Task }>, ok?: string, onFail?: (e: unknown) => boolean) =>
    useMutation({
      mutationFn: fn,
      onSuccess: () => { if (ok) toast(ok, 'success'); },
      onError: (e) => { if (!onFail?.(e)) toast(errMessage(e), 'error'); },
      onSettled: refresh,
    });

  // Two interns pressing Collect at once: the loser gets 409 (or 404 once the pool card is gone).
  const tooLate = (e: unknown) => {
    if (e instanceof ApiError && (e.status === 409 || e.status === 404)) { toast('Someone just took it', 'error'); return true; }
    return false;
  };

  return {
    claim: run((id: string) => claimTaskRequest(id), 'Task collected. Find it under My tasks.', tooLate),
    start: run((id: string) => startTaskRequest(id), 'Task started'),
    progress: run((v: { id: string; delta: number }) => progressTaskRequest(v.id, v.delta)),
    submit: run((v: { id: string; proofNote?: string; proofUploadId?: string }) => submitTaskRequest(v.id, v), 'Submitted for review'),
    release: run((id: string) => releaseTaskRequest(id), 'Task released to the pool'),
    review: run((v: { id: string; decision: 'approve' | 'reject'; note?: string }) => reviewTaskRequest(v.id, v), undefined),
  };
}
