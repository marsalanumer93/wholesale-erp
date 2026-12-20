'use client';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, tokens } from './api';

export interface Me {
  id: string; email: string; type: 'EMPLOYEE' | 'CUSTOMER'; customerId: string | null; employeeId?: string | null;
  firstName?: string; lastName?: string; roles: string[]; permissions: string[];
}
interface AuthCtx {
  user: Me | null; loading: boolean;
  login(email: string, password: string): Promise<Me>;
  logout(): Promise<void>;
  refreshMe(): Promise<void>;
  can(...perms: string[]): boolean;
}
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    if (!tokens.access && !tokens.refresh) { setUser(null); return; }
    try { setUser(await api.get<Me>('/auth/me')); } catch (e) {
      // Only a rejected session signs the user out; network errors and aborted requests keep the tokens.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { tokens.clear(); setUser(null); }
    }
  }, []);

  useEffect(() => {
    refreshMe().finally(() => setLoading(false));
    const onLogout = () => { tokens.clear(); setUser(null); };
    window.addEventListener('wh:logout', onLogout);
    return () => window.removeEventListener('wh:logout', onLogout);
  }, [refreshMe]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.post('/auth/login', { email, password });
    tokens.set(r.accessToken, r.refreshToken);
    const me = await api.get<Me>('/auth/me');
    setUser(me);
    return me;
  }, []);

  const logout = useCallback(async () => {
    const rt = tokens.refresh;
    try { if (rt) await api.post('/auth/logout', { refreshToken: rt }); } catch { /* ignore */ }
    tokens.clear(); setUser(null);
  }, []);

  const value = useMemo<AuthCtx>(() => ({
    user, loading, login, logout, refreshMe,
    can: (...perms) => !!user && perms.every((p) => user.permissions.includes(p)),
  }), [user, loading, login, logout, refreshMe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
