import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Deliberately no remote logging: personal data never leaves the device.
    console.error("LifeAdmin crashed", error.message, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
          <div className="card max-w-md p-6">
            <h1 className="text-lg">Something went wrong</h1>
            <p className="mt-2 text-sm text-muted">
              LifeAdmin hit an unexpected error. Your saved data is still on this device. Reloading usually
              fixes it.
            </p>
            <button
              className="mt-4 rounded-md bg-brand px-3 py-2 text-sm font-medium text-white"
              onClick={() => window.location.reload()}
            >
              Reload LifeAdmin
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      /* The app still works offline via local storage if the shell cache fails. */
    });
  });
}
