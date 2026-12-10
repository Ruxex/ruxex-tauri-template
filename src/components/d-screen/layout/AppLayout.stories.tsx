import type { Story } from "@ruxex/component-catalog";
import { Outlet, Route, Routes } from "react-router-dom";

import { AppLayout } from "./AppLayout";

export default { title: "D Screen / Layout / App Layout", contain: true };

export const Default: Story = () => (
  <Routes>
    <Route
      element={
        <AppLayout
          renderGitDiffPane={(target) => (
            <div className="p-4 text-sm" data-testid="catalog-diff-pane">
              Diff preview · {target.workspace}
            </div>
          )}
          renderTerminalPane={(tab) => (
            <div
              className="h-full bg-[#1e1e1e] p-4 font-mono text-sm text-[#d4d4d4]"
              data-testid="catalog-terminal-pane"
            >
              Terminal preview · {tab.cwd ?? "home"}
            </div>
          )}
          renderSubagentPane={(tab) => (
            <div className="p-4 text-sm" data-testid="catalog-subagent-pane">
              Subagent preview · {tab.threadId}
            </div>
          )}
        />
      }
      path="*"
    >
      <Route element={<Outlet />} path="*" />
    </Route>
  </Routes>
);
