import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMarkAllRead, useMarkRead, useNotifications, type Notification } from '../api/notifications';
import { safeLink } from '../lib/links';
import { timeAgo } from '../lib/timeAgo';

const PAGE = 20;

/** /notifications — full list for every portal (All / Unread, paged). Click = mark read + open the link. */
export default function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const q = useNotifications({ unread: unreadOnly, page, pageSize: PAGE });
  const mark = useMarkRead();
  const markAll = useMarkAllRead();
  const nav = useNavigate();
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / PAGE)) : 1;

  function openItem(n: Notification) {
    if (!n.readAt) mark.mutate(n.id);
    const to = safeLink(n.link);
    if (to) nav(to);
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Notifications</h1>
        <button type="button" disabled={markAll.isPending} onClick={() => markAll.mutate()} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Mark all read</button>
      </div>
      <div role="tablist" className="flex gap-1 border-b">
        {([[false, 'All'], [true, 'Unread']] as const).map(([v, label]) => (
          <button key={label} role="tab" aria-selected={unreadOnly === v} onClick={() => { setUnreadOnly(v); setPage(1); }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${unreadOnly === v ? 'border-emerald-600 font-medium text-emerald-700' : 'border-transparent text-gray-600'}`}>{label}</button>
        ))}
      </div>
      {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {q.error && <p role="alert" className="text-sm text-red-600">{q.error.message}</p>}
      {q.data && !q.data.items.length && <p className="text-sm text-gray-500">{unreadOnly ? 'Nothing unread.' : 'No notifications yet.'}</p>}
      <ul className="divide-y rounded-lg border bg-white">
        {q.data?.items.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => openItem(n)} className={`flex w-full items-start gap-3 px-3 py-3 text-left hover:bg-gray-50 ${n.readAt ? '' : 'bg-emerald-50/60'}`}>
              <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-emerald-600'}`} />
              <span className="min-w-0 flex-1">
                <span className={`block text-sm ${n.readAt ? 'text-gray-700' : 'font-medium text-gray-900'}`}>{n.title}{!n.readAt && <span className="sr-only"> (unread)</span>}</span>
                {n.body && <span className="block text-xs text-gray-600">{n.body}</span>}
              </span>
              <span className="shrink-0 text-xs text-gray-400">{timeAgo(n.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      {q.data && q.data.total > PAGE && (
        <div className="flex items-center justify-between text-sm">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">Previous</button>
          <span className="text-gray-600">Page {page} of {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">Next</button>
        </div>
      )}
    </div>
  );
}
