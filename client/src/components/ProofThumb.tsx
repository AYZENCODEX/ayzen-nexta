// S14 — one saved chat screenshot (image or PDF). Opens the full file in a new tab; optional remove button.
import { useState } from 'react';

export default function ProofThumb({ id, mime, onRemove }: { id: string; mime?: string; onRemove?: () => void }) {
  const [failed, setFailed] = useState(false);
  const url = `/api/uploads/${id}`;
  const isPdf = mime === 'application/pdf';
  return (
    <li className="relative overflow-hidden rounded-md border border-slate-200 bg-white">
      <a href={url} target="_blank" rel="noreferrer" aria-label="Open chat proof" className="grid h-24 place-items-center bg-slate-100">
        {isPdf || failed
          ? <span className="rounded bg-red-100 px-2 py-1 text-xs font-semibold text-red-700">{isPdf ? 'PDF' : 'File'}</span>
          : <img src={url} alt="Chat proof" onError={() => setFailed(true)} className="h-full w-full object-cover" />}
      </a>
      {onRemove && (
        <button
          type="button" onClick={onRemove} aria-label="Remove saved proof"
          className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80"
        >✕</button>
      )}
    </li>
  );
}
