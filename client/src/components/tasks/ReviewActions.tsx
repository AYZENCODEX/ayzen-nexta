// Approve / Reject (note required) for one submitted task. Used by the review queue and the task drawer.
import { useState } from 'react';
import type { Task } from '../../api/tasks';
import { Button, Modal, Textarea, useToast } from '../ui';
import { errMessage } from '../userUi';
import { useTaskActions } from './useTaskActions';

export default function ReviewActions({ task, onDone }: { task: Task; onDone?: () => void }) {
  const toast = useToast();
  const { review } = useTaskActions();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const approve = () =>
    review.mutate({ id: task.id, decision: 'approve' }, {
      onSuccess: () => { toast('Task approved', 'success'); onDone?.(); },
    });

  const reject = () => {
    if (!note.trim()) { setError('Tell the intern what to fix'); return; }
    review.mutate({ id: task.id, decision: 'reject', note: note.trim() }, {
      onSuccess: () => { toast('Task rejected', 'info'); setRejecting(false); setNote(''); onDone?.(); },
      onError: (e) => setError(errMessage(e)),
    });
  };

  return (
    <>
      <div className="flex gap-2">
        <Button loading={review.isPending && review.variables?.decision === 'approve'} disabled={review.isPending} onClick={approve}>Approve</Button>
        <Button variant="danger" disabled={review.isPending} onClick={() => { setError(''); setRejecting(true); }}>Reject</Button>
      </div>
      <Modal
        open={rejecting} onClose={() => setRejecting(false)} title={`Reject: ${task.title}`}
        footer={<>
          <Button variant="secondary" onClick={() => setRejecting(false)}>Cancel</Button>
          <Button variant="danger" loading={review.isPending} onClick={reject}>Reject task</Button>
        </>}
      >
        <Textarea label="Note for the intern (required)" value={note} onChange={(e) => { setNote(e.target.value); setError(''); }} error={error} maxLength={1000} autoFocus />
      </Modal>
    </>
  );
}
