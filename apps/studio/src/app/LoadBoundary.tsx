import { Component, type ReactNode } from "react";

export class LoadBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <p role="alert">
        This view couldn’t load. Save any plan edits, check the local Studio server and reload.
      </p>
    ) : (
      this.props.children
    );
  }
}
