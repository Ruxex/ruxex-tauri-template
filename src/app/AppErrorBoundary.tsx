import { Component, type ErrorInfo, type ReactNode } from "react";

import { ErrorFallback } from "@/components/c-pattern/errors/ErrorFallback";

type AppErrorBoundaryProps = {
  children: ReactNode;
};

type AppErrorBoundaryState = {
  hasError: boolean;
};

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("An uncaught application render error occurred.", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback fullScreen />;
    }

    return this.props.children;
  }
}
