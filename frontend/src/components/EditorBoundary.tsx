"use client";
import { Component, type ReactNode } from "react";

// If the editor ever crashes, say so (no quiet restart that looks like the page reloading); only the editor area is affected.
export default class EditorBoundary extends Component<{ children: ReactNode }, { error: Error | null; tries: number }> {
  state = { error: null as Error | null, tries: 0 };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("[editor]", error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="editor-crash">
          <span>The editor hit a problem. Your note is saved.</span>
          <button className="btn small secondary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}
