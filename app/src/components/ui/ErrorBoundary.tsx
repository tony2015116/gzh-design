import React from 'react';

interface ErrorBoundaryProps {
  /** 这个值一变就清掉错误、重新渲染（比如正文改了，可能已经修好） */
  resetKey?: unknown;
  /** 出错时显示的内容 */
  fallback: (error: Error) => React.ReactNode;
  /** 出错时的回调（记日志用） */
  onError?: (error: Error) => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** 渲染出错时只让这一块显示提示，不让整个窗口白屏 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error) {
    this.props.onError?.(error);
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
  }
}
