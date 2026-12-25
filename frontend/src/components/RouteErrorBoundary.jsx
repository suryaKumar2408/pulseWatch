import { Component } from 'react';

/**
 * Catches a rendering error in one page so the rest of the app (navigation, sign out)
 * keeps working instead of showing a blank screen. Give it a `key` that changes with the
 * route so it resets when the user navigates away.
 */
export default class RouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <section className="clients-page" role="alert">
        <h1 className="page-title">Something went wrong.</h1>
        <p className="page-subtitle">Reload the page to try again.</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </section>
    );
  }
}
