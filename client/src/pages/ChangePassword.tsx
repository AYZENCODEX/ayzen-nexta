import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, ME_KEY, changePasswordRequest } from '../api';
import { useAuth } from '../auth';
import { Button, Card, Input, useToast } from '../components/ui';

export default function ChangePassword() {
  const { me, logout } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const forced = me.user.mustChangePassword;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (next.length < 10) return setError('New password must be at least 10 characters');
    if (next.toLowerCase() === me.user.username) return setError('Password must not equal your username');
    if (next !== confirm) return setError('Passwords do not match');
    setBusy(true);
    try {
      await changePasswordRequest(current, next);
      await qc.invalidateQueries({ queryKey: ME_KEY });
      toast('Password changed', 'success');
      nav(`/${me.portal}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen grid place-items-center bg-slate-50 p-4">
      <div className="w-full max-w-sm space-y-4">
        <h1 className="text-center text-xl font-bold">{forced ? 'Set a new password' : 'Change password'}</h1>
        {forced && <p className="text-center text-sm text-slate-600">You must change your password before continuing.</p>}
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <Input label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
            <Input label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
            <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <Button type="submit" loading={busy} className="w-full">Change password</Button>
          </form>
        </Card>
        <p className="text-center text-sm">
          {forced
            ? <button className="text-indigo-600 hover:underline" onClick={async () => { await logout(); nav('/login', { replace: true }); }}>Log out</button>
            : <Link to={`/${me.portal}`} className="text-indigo-600 hover:underline">Back</Link>}
        </p>
      </div>
    </main>
  );
}
