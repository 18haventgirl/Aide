import { useEffect, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { validateToken, refreshToken, clearAuth } from '../store/slices/authSlice';
import { AuthManager } from '../lib/auth';

// Gate the initial restore only. A background refresh must not unmount a
// draft, reset the file picker or make a failed sign-in erase its own error.
export function useAuthInit() {
  const dispatch = useAppDispatch();
  const { isAuthenticated, user } = useAppSelector(state => state.auth);
  const [ready, setReady] = useState(() => !AuthManager.hasValidAuth());
  const started = useRef(false);

  useEffect(() => {
    if (ready || started.current) return;
    started.current = true;
    void dispatch(validateToken()).finally(() => setReady(true));
  }, [dispatch, ready]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== null && event.key !== 'auth_user' && event.key !== 'aide_cookie_session') return;
      if (isAuthenticated && AuthManager.getUser()?.user_id !== user?.user_id) {
        // The shared cookie now belongs to a different account. Reload the
        // session without revoking that new account in the other tab.
        window.location.reload();
      } else if (isAuthenticated && !AuthManager.hasValidAuth()) dispatch(clearAuth());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [dispatch, user?.user_id, isAuthenticated]);
  return { isInitialized: ready, isAuthenticated, user };
}

export function useAutoTokenRefresh() {
  const dispatch = useAppDispatch();
  const { isAuthenticated } = useAppSelector(state => state.auth);
  useEffect(() => {
    if (!isAuthenticated) return;
    const check = () => {
      if (AuthManager.isTokenExpired()) dispatch(clearAuth());
      else if (AuthManager.isTokenExpiringSoon() && document.visibilityState === 'visible') void dispatch(refreshToken());
    };
    const interval = setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', check); };
  }, [dispatch, isAuthenticated]);
}
