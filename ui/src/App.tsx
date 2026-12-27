import { useEffect, lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import ErrorBoundary from './components/ErrorBoundary';
import { setGlobalErrorHandler, setAuthFailureHandler } from './services/apiService';
import { useToast } from './hooks/useToast';
import { useAppDispatch } from './store/hooks';
import { clearAuth } from './store/slices/authSlice';
import { useAuthInit, useAutoTokenRefresh } from './hooks/useAuthInit';
import { responseErrorMessage } from './lib/api-errors';
import { AppLogo } from './components/app-logo';
import './studio/studio.css';
import './assistant/assistant.css';
import './assistant/shell.css';
import './assistant/conversation.css';
import './assistant/library.css';
import './assistant/records.css';
import './assistant/tools.css';

const Tour = lazy(() => import('./assistant/Tour'));

const Login = lazy(() => import('./pages/Login'));

function Loading() {
  return <div className="app-shell a-empty" role="status"><AppLogo /><p>正在加载工作空间…</p></div>;
}

function App() {
  const { error: showError } = useToast();
  const dispatch = useAppDispatch();
  const { isInitialized, isAuthenticated, user } = useAuthInit();
  useAutoTokenRefresh();
  useEffect(() => {
    setGlobalErrorHandler((error: string, details?: unknown) => showError(error, responseErrorMessage(details) || '请稍后重试'));
    setAuthFailureHandler(() => { dispatch(clearAuth()); });
    return () => { setGlobalErrorHandler(null); setAuthFailureHandler(null); };
  }, [showError, dispatch]);

  if (!isInitialized) return <Loading />;
  const signedIn = isAuthenticated && !!user;
  const privateSpace = signedIn ? <Dashboard key={user.user_id} demo={false} /> : <Navigate to="/login" replace />;
  const demo = <Dashboard key="demo" demo />;
  return <ErrorBoundary>
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={signedIn ? privateSpace : <Tour signedIn={false} />} />
        <Route path="/try" element={<Tour signedIn={signedIn} />} />
        <Route path="/demo" element={demo} />
        <Route path="/login" element={signedIn ? <Navigate to="/workspace" replace /> : <Login />} />
        <Route path="/workspace" element={privateSpace} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  </ErrorBoundary>;
}

export default App;
