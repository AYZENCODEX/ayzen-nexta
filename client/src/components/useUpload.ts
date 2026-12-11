// S12 — upload hook. Files upload as soon as they are added; the parent only submits `ids`.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ME_KEY, queryClient } from '../api';

export const UPLOAD_KINDS = ['chat_proof', 'task_proof', 'avatar', 'misc'] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';
const ALLOWED = new Set(ACCEPT.split(','));

export type UploadResult = { id: string; url: string; mime: string; size: number };
export type UploadItem = {
  localId: string; file: File; previewUrl: string | null; progress: number; // 0..100
  status: 'uploading' | 'done' | 'error'; error?: string; result?: UploadResult;
};

/** Quick client-side check (the server re-checks the real bytes). */
export function checkFile(file: File): string | null {
  if (file.size === 0) return 'File is empty';
  if (file.size > MAX_UPLOAD_BYTES) return 'File is larger than 5 MB';
  if (!ALLOWED.has(file.type)) return 'Only PNG, JPEG, WEBP or PDF files are allowed';
  return null;
}

/** POST one file with progress (fetch cannot report upload progress, XHR can). */
export function uploadFile(file: File, kind: UploadKind, onProgress: (pct: number) => void, signal?: AbortSignal): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/uploads');
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onerror = () => reject(new Error('Cannot reach the server'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.onload = () => {
      const data = xhr.response as (UploadResult & { error?: { message?: string } }) | { error?: { message?: string } } | null;
      if (xhr.status >= 200 && xhr.status < 300 && data && 'id' in data) return resolve(data);
      if (xhr.status === 401) queryClient.setQueryData(ME_KEY, null); // session died -> guards send us to /login
      reject(new Error(data?.error?.message ?? `Upload failed (${xhr.status})`));
    };
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('file', file);
    xhr.send(fd);
  });
}

export type UploadApi = ReturnType<typeof useUpload>;

/**
 * const up = useUpload('chat_proof', { max: 5 });
 * <FileDrop upload={up} />   ...   submit({ proofUploadId: up.ids[0] })
 */
export function useUpload(kind: UploadKind, opts: { max?: number } = {}) {
  const max = opts.max ?? 5;
  const [items, setItems] = useState<UploadItem[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const aborts = useRef(new Map<string, AbortController>());
  const itemsRef = useRef<UploadItem[]>([]);
  itemsRef.current = items;

  const patch = useCallback((localId: string, p: Partial<UploadItem>) =>
    setItems((xs) => xs.map((x) => (x.localId === localId ? { ...x, ...p } : x))), []);

  const start = useCallback((item: UploadItem) => {
    const ac = new AbortController();
    aborts.current.set(item.localId, ac);
    uploadFile(item.file, kind, (progress) => patch(item.localId, { progress }), ac.signal)
      .then((result) => patch(item.localId, { status: 'done', progress: 100, result }))
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        patch(item.localId, { status: 'error', error: e instanceof Error ? e.message : 'Upload failed' });
      })
      .finally(() => aborts.current.delete(item.localId));
  }, [kind, patch]);

  const add = useCallback((files: File[] | FileList) => {
    const msgs: string[] = [];
    const fresh: UploadItem[] = [];
    let room = max - itemsRef.current.length;
    for (const file of Array.from(files)) {
      const bad = checkFile(file);
      if (bad) { msgs.push(`${file.name}: ${bad}`); continue; }
      if (room <= 0) { msgs.push(`${file.name}: at most ${max} files`); continue; }
      room--;
      fresh.push({
        localId: crypto.randomUUID(), file, progress: 0, status: 'uploading',
        previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      });
    }
    setRejected(msgs);
    if (fresh.length === 0) return;
    setItems((xs) => [...xs, ...fresh]);
    fresh.forEach(start);
  }, [max, start]);

  /** Remove-before-save: drops it from the list so its id is never submitted. */
  const remove = useCallback((localId: string) => {
    aborts.current.get(localId)?.abort();
    setItems((xs) => {
      const gone = xs.find((x) => x.localId === localId);
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      return xs.filter((x) => x.localId !== localId);
    });
  }, []);

  const retry = useCallback((localId: string) => {
    const item = itemsRef.current.find((x) => x.localId === localId);
    if (!item) return;
    patch(localId, { status: 'uploading', progress: 0, error: undefined });
    start(item);
  }, [patch, start]);

  const clear = useCallback(() => {
    aborts.current.forEach((a) => a.abort());
    setItems((xs) => { xs.forEach((x) => x.previewUrl && URL.revokeObjectURL(x.previewUrl)); return []; });
    setRejected([]);
  }, []);

  useEffect(() => () => {
    aborts.current.forEach((a) => a.abort());
    itemsRef.current.forEach((x) => x.previewUrl && URL.revokeObjectURL(x.previewUrl));
  }, []);

  const done = items.filter((x): x is UploadItem & { result: UploadResult } => x.status === 'done' && !!x.result);
  return {
    kind, max, items, rejected, add, remove, retry, clear,
    ids: done.map((x) => x.result.id),
    urls: done.map((x) => x.result.url),
    uploading: items.some((x) => x.status === 'uploading'),
    hasError: items.some((x) => x.status === 'error'),
  };
}
