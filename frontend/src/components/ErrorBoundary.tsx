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
        className="card-raised my-8 border-[color:var(--fail-border)] bg-[color:var(--fail-bg)] p-6"
      >
        <h2 className="text-section font-semibold text-fail">
          {this.props.label ? `${this.props.label} could not be displayed` : 'Something went wrong'}
        </h2>
        <p className="mt-2 max-w-prose text-sm text-ink2">
          The scan finished, but this section failed to render. Try scanning again, and export the
          JSON if you need the raw result.
        </p>
        <p className="code-block mt-4">{error.message}</p>
        <button type="button" className="btn-outline tap mt-6" onClick={this.reset}>
          Try again
        </button>
      </div>
    );
  }
}
