import type { AuthToken, User } from './types';

// Browser credentials live exclusively in the same-origin HttpOnly cookie.
// A bearer is supported for non-browser API clients and stays in memory only.
const USER = 'auth_user';
const EXPIRES = 'auth_expires_at';
const COOKIE = 'aide_cookie_session';
let bearer: string | null = null;

export function sessionKey(session: AuthToken): string | null {
  return session.token_type === 'cookie' ? 'cookie' : session.access_token || null;
}

export class AuthManager {
  static saveAuth(session: AuthToken): void {
    bearer = session.token_type === 'cookie' ? null : session.access_token ?? null;
    localStorage.removeItem('auth_token');
    if (session.token_type === 'cookie') localStorage.setItem(COOKIE, '1');
    else localStorage.removeItem(COOKIE);
    localStorage.setItem(USER, JSON.stringify(session.user_info));
    localStorage.setItem(EXPIRES, String(Date.now() + session.expires_in * 1000));
  }

  static getToken(): string | null { return bearer; }

  static getUser(): User | null {
    try { return JSON.parse(localStorage.getItem(USER) ?? 'null') as User | null; }
    catch { return null; }
  }

  static getExpiresAt(): number | null {
    try { return Number(localStorage.getItem(EXPIRES)) || null; }
    catch { return null; }
  }

  static isTokenExpired(): boolean {
    const expires = this.getExpiresAt();
    return !expires || !Number.isFinite(expires) || Date.now() >= expires;
  }

  static getAuthState() {
    try {
      // Discard pre-upgrade tokens even if their old expiry is in the future.
      localStorage.removeItem('auth_token');
      const token = localStorage.getItem(COOKIE) === '1' ? 'cookie' : bearer;
      const user = this.getUser();
      if (token && user && !this.isTokenExpired()) return { token, user, isAuthenticated: true };
    } catch { /* Storage can be restricted by browser settings. */ }
    return { token: null, user: null, isAuthenticated: false };
  }

  static hasValidAuth(): boolean { return this.getAuthState().isAuthenticated; }

  static clearAuth(): void {
    bearer = null;
    for (const key of ['auth_token', USER, EXPIRES, COOKIE]) localStorage.removeItem(key);
  }

  static isTokenExpiringSoon(): boolean {
    return Date.now() + 30 * 60_000 >= (this.getExpiresAt() ?? 0);
  }
}
