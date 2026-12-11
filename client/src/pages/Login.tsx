import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import { Button, Card, Input, Spinner } from '../components/ui';

export default function Login() {
  const { me, loading, login } = useAuth();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="min-h-screen grid place-items-center"><Spinner /></div>;
  if (me) return <Navigate to={me.user.mustChangePassword ? '/change-password' : `/${me.portal}`} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await login(username, password);
      nav(res.user.mustChangePassword ? '/change-password' : `/${res.portal}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen grid place-items-center bg-slate-50 p-4">
      <div className="w-full max-w-sm space-y-4">
        <h1 className="text-center text-2xl font-bold text-indigo-700">Nexta</h1>
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <Input label="Username" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
            <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <Button type="submit" loading={busy} className="w-full">Log in</Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
