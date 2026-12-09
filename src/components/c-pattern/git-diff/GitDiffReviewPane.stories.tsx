import { parsePatchFiles, type CodeViewItem } from "@pierre/diffs";
import type { Story } from "@ruxex/component-catalog";
import { useEffect, useState } from "react";
import type { GitDiffFile } from "@/platform/git-diff";
import { GitDiffReviewPaneView } from "./GitDiffReviewPaneView";

export default { title: "C Pattern / Git Diff / Git Diff Review Pane" };

const patch = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,2 +1,2 @@
-export const greeting = "Hello";
+export const greeting = "Welcome";
 console.log(greeting);
`;
const parsed = parsePatchFiles(patch).flatMap((entry) => entry.files)[0];
const files: GitDiffFile[] = [
  { path: "src/app.ts", status: "modified", added: 1, deleted: 1, binary: false, patch: null },
  { path: "assets/logo.png", status: "modified", added: 0, deleted: 0, binary: true, patch: null },
];

function Example({ state }: { state: "loading" | "error" | "empty" | "changed" }) {
  const [expanded, setExpanded] = useState(false);
  const [version, setVersion] = useState(0);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setTheme(root.dataset.theme === "dark" ? "dark" : "light"));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  const items: CodeViewItem<undefined>[] = files.map((file) => {
    const collapsed = file.binary ? false : !expanded;
    return file.path === "src/app.ts" && expanded && parsed
      ? { id: file.path, type: "diff", fileDiff: parsed, collapsed, version }
      : {
          id: file.path,
          type: "file",
          file: { name: file.path, contents: "" },
          collapsed,
          version: file.binary ? 0 : version,
        };
  });
  return (
    <div className="h-[36rem] max-w-4xl border border-base-300 bg-base-100">
      <GitDiffReviewPaneView
        data={state === "changed" ? files : state === "empty" ? [] : undefined}
        isLoading={state === "loading"}
        isError={state === "error"}
        isOpen
        isRefreshing={false}
        items={items}
        patchStatusByPath={new Map()}
        diffOptions={{ diffStyle: "unified", theme: { light: "github-light", dark: "github-dark" }, themeType: theme }}
        onRefresh={() => setVersion((current) => current + 1)}
        onToggle={() => {
          setExpanded((current) => !current);
          setVersion((current) => current + 1);
        }}
      />
    </div>
  );
}

export const ChangedFiles: Story = () => <Example state="changed" />;
export const Empty: Story = () => <Example state="empty" />;
export const Loading: Story = () => <Example state="loading" />;
export const ErrorState: Story = () => <Example state="error" />;
