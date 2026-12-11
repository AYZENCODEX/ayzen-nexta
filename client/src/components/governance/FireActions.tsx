import { useState } from 'react';
import { useAlertPerson, useFirePerson } from '../../api/governance';

/**
 * Alert / Fire buttons for ONE intern row (POW variance list, people tables). Render it only for the President:
 *   {can(role, 'fire:intern') && <FireActions userId={row.id} username={row.username} />}
 * The server checks the permission again; the buttons are only a convenience.
 */
export default function FireActions({ userId, username, onDone }: { userId: string; username: string; onDone?: () => void }) {
  const [mode, setMode] = useState<null | 'alert' | 'fire'>(null);
  const [text, setText] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const alertM = useAlertPerson();
  const fireM = useFirePerson();
  const m = mode === 'fire' ? fireM : alertM;
  const valid = mode === 'fire' ? text.trim().length >= 3 : text.trim().length >= 1;

  const submit = () => {
    if (!mode || !valid) return;
    const after = (msg: string) => { setDone(msg); setMode(null); setText(''); onDone?.(); };
    if (mode === 'alert') alertM.mutate({ id: userId, message: text.trim() }, { onSuccess: () => after('Alert sent') });
    else fireM.mutate({ id: userId, reason: text.trim() }, { onSuccess: (r) => after(`Removed · ${r.leadsReleased} leads and ${r.tasksReleased} tasks released`) });
  };

  if (done) return <span className="text-xs text-emerald-700">{done}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {!mode && (
        <>
          <button type="button" className="rounded border border-amber-300 px-2 py-0.5 text-xs text-amber-800 hover:bg-amber-50" onClick={() => setMode('alert')}>Alert</button>
          <button type="button" className="rounded border border-red-300 px-2 py-0.5 text-xs text-red-700 hover:bg-red-50" onClick={() => setMode('fire')}>Fire</button>
        </>
      )}
      {mode && (
        <span className="flex flex-wrap items-center gap-1">
          <input
            autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
            aria-label={mode === 'fire' ? `Reason for removing ${username}` : `Alert message for ${username}`}
            placeholder={mode === 'fire' ? `Reason for removing ${username}` : `Message to ${username}`}
            className="w-56 rounded border px-2 py-0.5 text-xs"
          />
          <button type="button" disabled={!valid || m.isPending} onClick={submit}
            className={`rounded px-2 py-0.5 text-xs text-white disabled:opacity-50 ${mode === 'fire' ? 'bg-red-600' : 'bg-amber-600'}`}>
            {m.isPending ? '…' : mode === 'fire' ? 'Confirm removal' : 'Send alert'}
          </button>
          <button type="button" className="text-xs text-gray-500 hover:underline" onClick={() => { setMode(null); setText(''); }}>Cancel</button>
          {m.error && <span role="alert" className="text-xs text-red-600">{m.error.message}</span>}
        </span>
      )}
    </span>
  );
}
