import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled application error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        role="alert"
        style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '1rem',
          padding: '2rem',
          textAlign: 'center',
          fontFamily: "'Plus Jakarta Sans', 'Noto Sans TC', sans-serif",
          background: '#0b0f14',
          color: '#f2f5f8',
        }}
      >
        <h1 style={{ fontSize: '1.25rem', margin: 0 }}>
          Something went wrong
        </h1>
        <p style={{ maxWidth: '380px', margin: 0, color: '#94a3b8', fontSize: '0.95rem' }}>
          ShadeWalk HK encountered an unexpected error. Please reload the page to
          try again.
        </p>
        <button
          type="button"
          onClick={this.handleReload}
          style={{
            padding: '0.6rem 1.25rem',
            borderRadius: '999px',
            border: '1px solid rgba(255,255,255,0.2)',
            background: '#0d9488',
            color: '#ffffff',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Reload app
        </button>
      </main>
    );
  }
}
