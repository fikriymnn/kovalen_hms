import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshSession, session, setAccessToken, unwrap, type Schemas } from '../api/client';
import { deviceInfo, remember } from '../lib/device';

export type UserProfile = Schemas['UserProfile'];
export type AccessibleProperty = Schemas['AccessibleProperty'];

type Status = 'loading' | 'anonymous' | 'authenticated';

interface AuthValue {
  status: Status;
  user: UserProfile | null;
  login: (username: string, password: string) => Promise<UserProfile>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  reloadProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<UserProfile | null>(null);

  const reloadProfile = useCallback(async () => {
    setUser(unwrap(await api.GET('/api/v1/auth/me')));
  }, []);

  const expire = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus('anonymous');
  }, []);

  // Saat halaman dibuka: coba lanjutkan sesi dari cookie refresh token
  useEffect(() => {
    session.onExpired(expire);
    let cancelled = false;
    void (async () => {
      if (await refreshSession()) {
        try {
          const me = unwrap(await api.GET('/api/v1/auth/me'));
          if (!cancelled) {
            setUser(me);
            setStatus('authenticated');
          }
          return;
        } catch {
          // jatuh ke anonymous
        }
      }
      if (!cancelled) setStatus('anonymous');
    })();
    return () => {
      cancelled = true;
    };
  }, [expire]);

  const login = useCallback(async (username: string, password: string) => {
    const res = unwrap(await api.POST('/api/v1/auth/login', { body: { username, password, device: deviceInfo() } }));
    setAccessToken(res.accessToken, res.accessTokenExpiresIn);
    setUser(res.user);
    setStatus('authenticated');
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.POST('/api/v1/auth/logout', { body: {} });
    } finally {
      remember('hms.lastProperty', null);
      expire();
    }
  }, [expire]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const pair = unwrap(await api.POST('/api/v1/auth/change-password', { body: { currentPassword, newPassword } }));
      setAccessToken(pair.accessToken, pair.accessTokenExpiresIn);
      await reloadProfile();
    },
    [reloadProfile],
  );

  const value = useMemo(() => ({ status, user, login, logout, changePassword, reloadProfile }), [status, user, login, logout, changePassword, reloadProfile]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth di luar AuthProvider');
  return ctx;
}

export const can = (p: AccessibleProperty | undefined, permission: string) => Boolean(p?.permissions.includes(permission));
