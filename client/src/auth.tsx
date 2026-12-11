import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PORTALS, type Portal } from '../../shared/roles';
import { ME_KEY, loginRequest, logoutRequest, useMe, type Me } from './api';
import { Spinner } from './components/ui';
import NotFound from './pages/NotFound';

type AuthCtx = {
  me: Me | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
};
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useMe();
  const value = useMemo<AuthCtx>(
    () => ({
      me: q.data ?? null,
      loading: q.isLoading,
      login: async (u, p) => {
        const me = await loginRequest(u, p);
        qc.setQueryData(ME_KEY, me);
        return me;
      },
      logout: async () => {
        try { await logoutRequest(); } finally {
          qc.setQueryData(ME_KEY, null);
          qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] }); // drop other users' cached data
        }
      },
    }),
    [q.data, q.isLoading, qc],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

const FullSpinner = () => <div className="min-h-screen grid place-items-center"><Spinner /></div>;

/** Logged in (else /login). Users who must change their password are pinned to /change-password. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullSpinner />;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (me.user.mustChangePassword && loc.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return <>{children}</>;
}

/** Only the user's own portal; any other portal URL bounces to their own. */
export function RequirePortal({ portal, children }: { portal: Portal; children: ReactNode }) {
  const { me } = useAuth();
  if (!me) return null;
  if (me.portal !== portal) return <Navigate to={`/${me.portal}`} replace />;
  return <>{children}</>;
}

/** Element for `/:portal/*` — validates the URL segment, then applies the guards. */
export function PortalGate({ children }: { children: (portal: Portal) => ReactNode }) {
  const { portal } = useParams();
  if (!PORTALS.includes(portal as Portal)) return <NotFound />;
  return (
    <RequireAuth>
      <RequirePortal portal={portal as Portal}>{children(portal as Portal)}</RequirePortal>
    </RequireAuth>
  );
}

export function HomeRedirect() {
  const { me, loading } = useAuth();
  if (loading) return <FullSpinner />;
  return <Navigate to={me ? `/${me.portal}` : '/login'} replace />;
}
