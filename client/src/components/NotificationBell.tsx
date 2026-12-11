import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount, type Notification } from '../api/notifications';
import { safeLink } from '../lib/links';
import { timeAgo } from '../lib/timeAgo';

/** Topbar bell: unread badge (polled every 30 s), dropdown with the latest 10, click = mark read + open `link`, "Mark all read", link to the full page (`allHref`, default /notifications; pass `/${portal}/notifications` if you register the page per portal). */
export function NotificationBell({ allHref = '/notifications' }: { allHref?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const count = useUnreadCount();
  const list = useNotifications({ pageSize: 10, enabled: open });
  const mark = useMarkRead();
  const markAll = useMarkAllRead();
  const unread = count.data ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  function openItem(n: Notification) {
    if (!n.readAt) mark.mutate(n.id);
    setOpen(false);
    const to = safeLink(n.link);
    if (to) nav(to);
  }

  return (
    <div ref={root} className="relative">
      <button type="button" aria-haspopup="true" aria-expanded={open} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onClick={() => setOpen((o) => !o)}
        className="relative rounded-md p-2 hover:bg-gray-100">
        <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[11px] font-medium leading-[1.1rem] text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 w-80 max-w-[calc(100vw-1rem)] rounded-lg border bg-white shadow-lg">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="text-sm font-medium">Notifications</span>
            <button type="button" disabled={!unread || markAll.isPending} onClick={() => markAll.mutate()} className="text-xs text-emerald-700 underline disabled:text-gray-400 disabled:no-underline">Mark all read</button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {list.isLoading && <p className="p-3 text-sm text-gray-500">Loading…</p>}
            {list.error && <p role="alert" className="p-3 text-sm text-red-600">{list.error.message}</p>}
            {list.data && !list.data.items.length && <p className="p-3 text-sm text-gray-500">You are all caught up.</p>}
            {list.data?.items.map((n) => (
              <button key={n.id} type="button" role="menuitem" onClick={() => openItem(n)} className={`block w-full border-b px-3 py-2 text-left last:border-b-0 hover:bg-gray-50 ${n.readAt ? '' : 'bg-emerald-50/60'}`}>
                <span className={`block text-sm ${n.readAt ? 'text-gray-700' : 'font-medium text-gray-900'}`}>{n.title}</span>
                {n.body && <span className="block truncate text-xs text-gray-600">{n.body}</span>}
                <span className="block text-xs text-gray-400">{timeAgo(n.createdAt)}</span>
              </button>
            ))}
          </div>
          <div className="border-t px-3 py-2 text-center"><Link to={allHref} onClick={() => setOpen(false)} className="text-sm text-emerald-700 underline">View all</Link></div>
        </div>
      )}
    </div>
  );
}
