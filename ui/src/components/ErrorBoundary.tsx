import { Component, type ErrorInfo, type ReactNode } from 'react';

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(_error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) console.warn('Aide failed to render', info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="a-empty" role="alert">
        <h1>这个页面暂时无法显示</h1>
        <p>刷新后会丢失未保存的内容。若问题反复出现，请联系服务维护者，反馈时请勿附上个人资料。</p>
        <button className="a-link" onClick={() => window.location.reload()}>重新加载</button>
      </div>
    );
  }
}

export default ErrorBoundary;
