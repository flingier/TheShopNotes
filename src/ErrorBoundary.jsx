import { Component } from "react";
import Shell from "./Shell.jsx";

function errorMessage(error) {
  if (error instanceof Error && typeof error.message === "string" && error.message) return error.message;
  return "Something went wrong.";
}

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.reset = () => this.setState({ error: null });
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Shell>
        <section className="wrap auth-wrap">
          <div className="sheet auth-sheet">
            <p className="kicker">Page error</p>
            <h1>This page could not be shown.</h1>
            <p className="form-error" role="alert">
              {errorMessage(this.state.error)}
            </p>
            <div className="actions">
              <button className="button button-navy" type="button" onClick={this.reset}>
                Try again
              </button>
              <a className="button button-line" href="/">
                Back to the notes
              </a>
            </div>
          </div>
        </section>
      </Shell>
    );
  }
}
