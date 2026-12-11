import { useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Portal } from '../../../shared/roles';
import { useAuth } from '../auth';
import { NAV } from '../nav';
import NotFound from '../pages/NotFound';
import NotificationsPage from '../pages/NotificationsPage';
import Placeholder from '../pages/Placeholder';
import { PAGES } from '../pages/registry';
import { NotificationBell } from './NotificationBell';
import { Drawer } from './ui';

const PORTAL_LABEL: Record<string, string> = {
  intern: 'Intern portal', manager: 'Manager portal', hr: 'HR portal', admin: 'Admin portal', cm: 'Community portal', it: 'IT portal',
};

function initials(name: string) {
  return name.split(/[._\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
}

function Menu({ portal, onNavigate }: { portal: Portal; onNavigate?: () => void }) {
  const groups: { name: string; items: (typeof NAV)[Portal] }[] = [];
  for (const i of NAV[portal]) {
    const name = i.group ?? 'Workspace';
    let g = groups.find((x) => x.name === name);
    if (!g) { g = { name, items: [] }; groups.push(g); }
    g.items.push(i);
  }
  return (
    <nav aria-label="Main" className="flex flex-col gap-5 px-3 py-4">
      {groups.map((g) => (
        <div key={g.name}>
          <div className="nx-label px-3 pb-2 text-[11px] font-semibold uppercase text-slate-500">{g.name}</div>
          <div className="flex flex-col gap-0.5">
            {g.items.map((i) => (
              <NavLink
                key={i.to} to={i.to} end onClick={onNavigate}
                className={({ isActive }) =>
                  `relative rounded-lg px-3 py-2 text-sm font-medium transition ${isActive
                    ? 'bg-indigo-500/15 text-white ring-1 ring-inset ring-indigo-400/30'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'}`}
              >
                {i.label}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-3 px-5 py-5">
      <div className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-500 text-white shadow-lg shadow-indigo-500/40">✦</div>
      <div>
        <div className="text-lg font-semibold leading-none text-white">Nexta</div>
        <div className="nx-label mt-1 text-[10px] uppercase text-slate-500">Operating system</div>
      </div>
    </div>
  );
}

export default function PortalLayout({ portal }: { portal: Portal }) {
  const { me, logout } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!me) return null;

  const doLogout = async () => {
    setBusy(true);
    try { await logout(); } finally { setBusy(false); nav('/login', { replace: true }); }
  };

  const current = NAV[portal].find((i) => i.to === pathname)?.label ?? (pathname.endsWith('/notifications') ? 'Notifications' : '');

  return (
    <div className="min-h-screen text-slate-900 md:flex">
      <aside className="nx-side sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-y-auto md:flex">
        <Brand />
        <div className="mx-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
          <div className="nx-label text-[10px] font-semibold uppercase text-slate-400">{PORTAL_LABEL[portal]}</div>
          <div className="text-sm font-medium capitalize text-white">{me.user.role.replace('_', ' ')}</div>
        </div>
        <Menu portal={portal} />
        <div className="mt-auto p-3">
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-full bg-indigo-500 text-xs font-semibold text-white">{initials(me.user.username)}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-white">{me.user.username}</div>
              <div className="truncate text-xs capitalize text-slate-400">{me.user.role.replace('_', ' ')}</div>
            </div>
            <button aria-label="Log out" disabled={busy} onClick={doLogout} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">⏻</button>
          </div>
        </div>
      </aside>

      <Drawer open={open} onClose={() => setOpen(false)} title="Menu">
        <div className="nx-side">
          <Brand />
          <Menu portal={portal} onNavigate={() => setOpen(false)} />
        </div>
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur md:px-8">
          <button aria-label="Open menu" className="rounded-md p-2 text-slate-700 hover:bg-slate-100 md:hidden" onClick={() => setOpen(true)}>☰</button>
          <div className="text-sm text-slate-500">
            {PORTAL_LABEL[portal]}{current && <> <span className="mx-1 text-slate-300">/</span> <span className="font-medium text-slate-900">{current}</span></>}
          </div>
          <div className="ml-auto flex items-center gap-3">
            <NotificationBell allHref={`/${portal}/notifications`} />
            <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 sm:flex">
              <div className="grid h-8 w-8 place-items-center rounded-full bg-indigo-600 text-xs font-semibold text-white">{initials(me.user.username)}</div>
              <div className="leading-tight">
                <div className="text-sm font-semibold">{me.user.username}</div>
                <div className="text-xs capitalize text-slate-500">{me.user.role.replace('_', ' ')}</div>
              </div>
            </div>
          </div>
        </header>
        <main className="flex-1 p-4 md:p-8">
          <Routes>
            {NAV[portal].map((i) => {
              const rel = i.to.replace(`/${portal}`, '').replace(/^\//, '');
              const page = PAGES[i.to] ?? <Placeholder item={i} />;
              return rel === ''
                ? <Route key={i.to} index element={page} />
                : <Route key={i.to} path={rel} element={page} />;
            })}
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="*" element={<NotFound inline />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
