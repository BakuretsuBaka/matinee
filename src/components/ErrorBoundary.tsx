import { Component, type ReactNode } from 'react';

/**
 * A crash in one page shows a way out instead of a blank window. `resetKey` (the route) clears the error
 * when you navigate somewhere else.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: undefined });
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="page">
        <div className="empty-state">
          <h2>Something went wrong on this page</h2>
          <p>{error.message}</p>
          <div className="actions">
            <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
            <button className="btn" onClick={() => window.history.back()}>Go back</button>
          </div>
        </div>
      </main>
    );
  }
}
