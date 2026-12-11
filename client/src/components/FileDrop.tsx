// S12 — multi-file drop zone with previews, progress and remove-before-save. Pair with useUpload().
import { useRef, useState, type DragEvent } from 'react';
import { ACCEPT, MAX_UPLOAD_BYTES, type UploadApi, type UploadItem } from './useUpload';

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function FileDrop({ upload, disabled = false, label = 'Drop screenshots here or click to choose' }: {
  upload: UploadApi; disabled?: boolean; label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const full = upload.items.length >= upload.max;
  const blocked = disabled || full;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!blocked) upload.add(e.dataTransfer.files);
  };

  return (
    <div className="space-y-3">
      <div
        role="button" tabIndex={blocked ? -1 : 0} aria-disabled={blocked} aria-label={label}
        onClick={() => !blocked && input.current?.click()}
        onKeyDown={(e) => { if (!blocked && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); if (!blocked) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`grid place-items-center rounded-lg border-2 border-dashed px-4 py-6 text-center text-sm transition ${
          blocked ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
            : over ? 'cursor-pointer border-indigo-500 bg-indigo-50 text-indigo-700'
            : 'cursor-pointer border-slate-300 text-slate-600 hover:border-indigo-400 hover:bg-slate-50'}`}
      >
        <div className="font-medium">{full ? `Maximum ${upload.max} files added` : label}</div>
        <div className="mt-1 text-xs text-slate-500">PNG, JPEG, WEBP or PDF · up to {kb(MAX_UPLOAD_BYTES)} each · {upload.items.length}/{upload.max}</div>
        <input
          ref={input} type="file" multiple accept={ACCEPT} className="hidden" disabled={blocked}
          onChange={(e) => { if (e.target.files) upload.add(e.target.files); e.target.value = ''; }}
        />
      </div>

      {upload.rejected.length > 0 && (
        <ul role="alert" className="space-y-0.5 text-xs text-red-600">
          {upload.rejected.map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      )}

      {upload.items.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {upload.items.map((it) => <Tile key={it.localId} item={it} upload={upload} />)}
        </ul>
      )}
    </div>
  );
}

function Tile({ item, upload }: { item: UploadItem; upload: UploadApi }) {
  return (
    <li className="relative overflow-hidden rounded-md border border-slate-200 bg-white">
      <div className="grid h-24 place-items-center bg-slate-100">
        {item.previewUrl
          ? <img src={item.previewUrl} alt={item.file.name} className="h-full w-full object-cover" />
          : <span className="rounded bg-red-100 px-2 py-1 text-xs font-semibold text-red-700">PDF</span>}
      </div>
      <div className="space-y-1 p-2">
        <div className="truncate text-xs font-medium text-slate-700" title={item.file.name}>{item.file.name}</div>
        <div className="text-[11px] text-slate-500">{kb(item.file.size)}</div>
        {item.status === 'uploading' && (
          <div className="h-1.5 overflow-hidden rounded bg-slate-200" role="progressbar" aria-valuenow={item.progress} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-indigo-600 transition-all" style={{ width: `${item.progress}%` }} />
          </div>
        )}
        {item.status === 'done' && <div className="text-[11px] font-medium text-green-700">Uploaded</div>}
        {item.status === 'error' && (
          <div className="text-[11px] text-red-600">
            {item.error}{' '}
            <button type="button" onClick={() => upload.retry(item.localId)} className="font-medium underline">Retry</button>
          </div>
        )}
      </div>
      <button
        type="button" onClick={() => upload.remove(item.localId)} aria-label={`Remove ${item.file.name}`}
        className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80"
      >✕</button>
    </li>
  );
}
