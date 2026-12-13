import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Catches a render failure below it and shows a recoverable panel.
 *
 * Before this, one throwing view took the whole module down: React unmounts the
 * tree on an uncaught error, so a `data.people.map` on a payload the legacy
 * backend answered differently (or a null row) left a blank page until the user
 * hard-reloaded. In the shell that also lost the sidebar and their place.
 *
 * Two placements, on purpose:
 *   - around the view area (keyed by view, so navigating away clears it), so a
 *     bad panel costs one panel and the sidebar and top bar keep working;
 *   - around the whole app in main.tsx, so a crash in the shell itself still
 *     renders something with a reload control instead of white.
 *
 * It does not swallow the error: `componentDidCatch` logs it, and the fallback
 * shows the message, so a real defect stays visible instead of becoming a
 * silent empty state.
 */
export class ViewBoundary extends Component<
  { children: ReactNode; what?: string; onReset?: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Console, not a silent catch: a caught render error is still a bug.
    console.error(`[nexta] ${this.props.what ?? "view"} crashed:`, error, info.componentStack);
  }

  private reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const what = this.props.what ?? "this view";
    return (
      <div className="nx-card" role="alert" style={{ margin: 16 }}>
        <header>
          <h2>{what} could not render</h2>
          <span className="nx-sub">{error.message || "unexpected response shape"}</span>
        </header>
        <div className="nx-actions">
          <button className="nx-btn" onClick={this.reset}>
            try again
          </button>
          <button className="nx-btn" data-variant="ghost" onClick={() => window.location.reload()}>
            reload nexta
          </button>
        </div>
      </div>
    );
  }
}
