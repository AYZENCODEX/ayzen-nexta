import { useState } from 'react';

/**
 * "Export CSV" button. Downloads through fetch (cookie auth) so a 403/404 shows a message instead of saving an error file.
 *   <ExportCsvButton path="/api/export/leads.csv" params={{ status, internId }} />
 * `params` with empty values are dropped. The file name comes from the server (Content-Disposition).
 */
export function ExportCsvButton({ path, params = {}, label = 'Export CSV' }: { path: string; params?: Record<string, string | undefined>; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true); setError(null);
    try {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
      const res = await fetch(`${path}${q.toString() ? `?${q}` : ''}`, { credentials: 'include' });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? res.statusText);
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'export.csv';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={run} disabled={busy} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">{busy ? 'Preparing…' : label}</button>
      {error && <span role="alert" className="text-sm text-red-600">{error}</span>}
    </span>
  );
}
