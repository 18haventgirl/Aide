import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { login, clearError } from '../store/slices/authSlice';
import type { LoginCredentials } from '../lib/types';
import { AppLogo } from '../components/app-logo';
import { Button } from '../components/ui/button';
import { Eye, EyeOff, Lock, User, AlertCircle, Loader2, ArrowLeft, ShieldCheck } from 'lucide-react';

import { Sky } from '../assistant/Sky';

const Login: React.FC = () => {
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { isLoading, error, isAuthenticated } = useAppSelector((state) => state.auth);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginCredentials>({ mode: 'onBlur' });

  useEffect(() => {
    return () => { dispatch(clearError()); };
  }, [dispatch]);

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const onSubmit = async (data: LoginCredentials) => {
    dispatch(clearError());
    try {
      await dispatch(login(data)).unwrap();
    } catch {
      // handled in store
    }
  };

  return (
    <div className="app-shell a-signin pa-signin">
      <div className="a-signin-frame">
        <aside>
          <Sky className="pa-signin-art" />
          <div className="pa-signin-brand"><AppLogo /></div>
          <div className="pa-signin-copy">
            <h1>从今天开始，<br />一起把想法变成行动。</h1>
            <p>记住你的偏好，理清下一步，陪你完成每个计划。</p>
          </div>
        </aside>
        <main>
          <div className="w-full">
            <div className="pa-signin-small"><AppLogo /></div>
            <h2>登录个人空间</h2>
            <p className="pa-signin-sub">欢迎回来，继续上次的计划。</p>
          {/* Error */}
          {error && (
            <div role="alert" className="mb-6 p-3.5 bg-destructive/10 border border-destructive/20 rounded-xl flex items-center gap-3 animate-fade-in">
              <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0" />
              <span className="text-sm text-destructive/90">{error}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="login-username" className="block text-base font-medium text-foreground">
                用户名
              </label>
              <div className="relative">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/50" />
                <input
                  id="login-username"
                  {...register('username', {
                    required: '请输入用户名',
                    minLength: { value: 2, message: '用户名至少2个字符' },
                  })}
                  type="text"
                  className="field-control h-12 !pl-10 !pr-4"
                  placeholder="请输入用户名"
                  autoComplete="username"
                />
              </div>
              {errors.username && (
                <p className="text-destructive text-xs ml-1 animate-fade-in">{errors.username.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-base font-medium text-foreground">
                密码
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/50" />
                <input
                  id="login-password"
                  {...register('password', {
                    required: '请输入密码',
                    minLength: { value: 6, message: '密码至少6个字符' },
                  })}
                  type={showPassword ? 'text' : 'password'}
                  className="field-control h-12 !pl-10 !pr-12"
                  placeholder="请输入密码"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg hover:bg-muted transition-colors"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4 text-muted-foreground/60" />
                  ) : (
                    <Eye className="h-4 w-4 text-muted-foreground/60" />
                  )}
                </button>
              </div>
              {errors.password && (
                <p className="text-destructive text-xs ml-1 animate-fade-in">{errors.password.message}</p>
              )}
            </div>

            <Button
              type="submit"
              className="h-12 w-full"
              disabled={isLoading}
            >
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  登录中...
                </span>
              ) : (
                '登录'
              )}
            </Button>
          </form>

          <p className="a-privacy"><ShieldCheck size={16} />请使用部署者创建的账号。</p>
          <Link className="a-link" to="/try"><ArrowLeft size={16} />免登录体验示例</Link>
          </div>
        </main>
      </div>
    </div>
  );
};

export default Login;
