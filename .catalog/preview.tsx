import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { applyUiTheme } from "../src/app/ui-themes";
import { ThreadReadStateProvider } from "../src/app/thread-read-state";
import { UiPreferencesProvider } from "../src/app/ui-preferences";

import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false },
  },
});

export const Provider = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <ThreadReadStateProvider>
      <UiPreferencesProvider>{children}</UiPreferencesProvider>
    </ThreadReadStateProvider>
  </QueryClientProvider>
);

export function wrapVariant(children: ReactNode, title: string) {
  return title === "Feature / Layout / Browser Navigation Bar"
    ? children
    : <MemoryRouter>{children}</MemoryRouter>;
}

export function onThemeChange(mode: "light" | "dark") {
  applyUiTheme({ accentColor: "blue", preset: "system" }, mode);
}
