import React, { type ErrorInfo, type ReactNode } from 'react';
import i18n from '../locales/i18n';

const tr = (key: string, fallback: string): string => {
  try {
    return i18n.t(key) || fallback;
  } catch {
    return fallback;
  }
};

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, copied: false };
  private copyTimer: number | null = null;

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('渲染错误已被边界捕获：', error, info?.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null, copied: false });
    }
  }

  componentWillUnmount(): void {
    if (this.copyTimer !== null) window.clearTimeout(this.copyTimer);
  }

  handleCopyError = (): void => {
    const text = String(this.state.error?.stack || this.state.error?.message || this.state.error || '');
    if (!text) return;
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        if (this.copyTimer !== null) window.clearTimeout(this.copyTimer);
        this.setState({ copied: true });
        this.copyTimer = window.setTimeout(() => {
          this.copyTimer = null;
          this.setState({ copied: false });
        }, 2000);
      })
      .catch(() => {});
  };

  handleGoHome = (): void => {
    window.location.hash = '#/new';
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.error) {
      if (this.props.fallback !== undefined) return this.props.fallback;
      const detailText = String(this.state.error?.message || this.state.error).slice(0, 400);
      return (
        <div
          role="alert"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '100dvh',
            padding: 24,
            background: 'var(--page-bg, #f7f5f0)',
            color: 'var(--ink, #1f1d1a)',
          }}
        >
          <div style={{ width: '100%', maxWidth: 420 }}>
            <h1 className="font-editorial-serif" style={{ fontSize: 24, margin: 0, textWrap: 'balance' }}>
              {tr('errorBoundaryTitle', '页面未能加载')}
            </h1>
            <p
              style={{
                marginTop: 10,
                marginBottom: 20,
                fontSize: 14,
                lineHeight: 1.6,
                textWrap: 'pretty',
                color: 'var(--ink-muted, #59544c)',
              }}
            >
              {tr('errorBoundaryHint', '请刷新页面或返回首页。')}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                  minHeight: 40,
                  padding: '0 16px',
                  borderRadius: 8,
                  border: 'none',
                  cursor: 'pointer',
                  background: 'var(--ink, #1f1d1a)',
                  color: 'var(--page-bg, #f7f5f0)',
                  fontSize: 14,
                  fontWeight: 500,
                }}
              >
                {tr('reloadPage', '刷新页面')}
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                style={{
                  minHeight: 40,
                  padding: '0 16px',
                  borderRadius: 8,
                  border: '1px solid var(--border, rgba(31,29,26,0.14))',
                  cursor: 'pointer',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 14,
                  fontWeight: 500,
                }}
              >
                {tr('backToHome', '返回首页')}
              </button>
            </div>
            <details style={{ marginTop: 20 }}>
              <summary
                style={{
                  fontSize: 12,
                  color: 'var(--ink-muted, #59544c)',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                {tr('errorBoundaryDetailLabel', '查看技术详情')}
              </summary>
              <div
                style={{
                  marginTop: 8,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--border, rgba(31,29,26,0.14))',
                  fontSize: 12,
                  lineHeight: 1.5,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  wordBreak: 'break-word',
                  color: 'var(--ink-muted, #59544c)',
                }}
              >
                <div>{detailText}</div>
                <button
                  type="button"
                  onClick={this.handleCopyError}
                  style={{
                    marginTop: 8,
                    padding: '6px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--border, rgba(31,29,26,0.14))',
                    background: 'transparent',
                    color: 'inherit',
                    fontSize: 12,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  {this.state.copied
                    ? tr('errorDetailCopied', '已复制错误信息')
                    : tr('copyErrorDetail', '复制错误信息')}
                </button>
              </div>
            </details>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
