import { Button, useToast } from './ui';

/** Shows a temporary password. The caller keeps it in component state only, so it disappears when closed. */
export default function TempPasswordPanel({ username, password }: { username: string; password: string }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      toast('Password copied', 'success');
    } catch {
      toast('Could not copy — select the password and copy it manually', 'error');
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Temporary password for <b>{username}</b>. It is shown <b>only once</b>; they must change it at first login.
      </p>
      <div className="flex items-center gap-2">
        <code className="flex-1 select-all break-all rounded-md bg-slate-100 px-3 py-2 font-mono text-base tracking-wide">{password}</code>
        <Button variant="secondary" onClick={copy}>Copy</Button>
      </div>
    </div>
  );
}
