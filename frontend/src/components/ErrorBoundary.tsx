import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Shown above the error so the user knows which part failed. */
  label?: string;
}

interface State {
  error: Error | null;
}

/**
 * Reports are built from text taken off the scanned page, so a value the
 * renderer does not expect must not blank the whole application. This keeps the
 * rest of the page usable and tells the user what to do next.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Rendering failed:', error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        role="alert"
        className="card my-6 border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] p-5"
      >
        <h2 className="font-semibold text-danger">
          {this.props.label ? `${this.props.label} could not be displayed` : 'Something went wrong'}
        </h2>
        <p className="mt-1 text-sm text-ink2">
          The scan finished, but this section failed to render. Try scanning again, and export the
          JSON if you need the raw result.
        </p>
        <p className="mt-2 font-mono text-xs text-ink3">{error.message}</p>
        <button type="button" className="btn-outline mt-4" onClick={this.reset}>
          Try again
        </button>
      </div>
    );
  }
}
