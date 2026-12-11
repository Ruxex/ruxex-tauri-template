import type { Story } from "@ruxex/component-catalog";
import type { FsReadDirectoryEntry } from "@/protocol/generated/v2/FsReadDirectoryEntry";
import type { WorkspaceExplorerFile } from "@/platform/native";
import { WorkspaceExplorerPane } from "./WorkspaceExplorerPane";

export default { title: "C Pattern / Workspace Explorer / Workspace Explorer Pane" };

const directories: Record<string, FsReadDirectoryEntry[]> = {
  "/workspace/ruxex": [
    { fileName: "assets", isDirectory: true, isFile: false },
    { fileName: "src", isDirectory: true, isFile: false },
    { fileName: "Cargo.toml", isDirectory: false, isFile: true },
    { fileName: "README.md", isDirectory: false, isFile: true },
  ],
  "/workspace/ruxex/src": [
    { fileName: "components", isDirectory: true, isFile: false },
    { fileName: "app.tsx", isDirectory: false, isFile: true },
    { fileName: "main.tsx", isDirectory: false, isFile: true },
  ],
  "/workspace/ruxex/assets": [{ fileName: "logo.svg", isDirectory: false, isFile: true }],
};

const readDirectory = async (_workspace: string, path: string) => directories[path] ?? [];

function toBase64(value: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}

const previewFiles: Record<string, string> = {
  "Cargo.toml": '[package]\nname = "ruxex"\nversion = "0.1.0"\n',
  "README.md": "# Ruxex\n\nA workspace explorer preview.\n",
  "app.tsx": "export function App() {\n  return <main>Hello, world!</main>;\n}\n",
  "main.tsx": 'import { createRoot } from "react-dom/client";\n',
  "logo.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" rx="16" fill="#dbeafe"/><circle cx="160" cy="90" r="48" fill="#2563eb"/></svg>',
};

const readFile = async (_workspace: string, path: string): Promise<WorkspaceExplorerFile> => ({
  dataBase64: toBase64(previewFiles[path.split(/[\\/]/).at(-1) ?? ""] ?? ""),
  tooLarge: false,
});

export const Loaded: Story = () => (
  <div className="h-[32rem] w-96 overflow-hidden rounded-box border border-base-300">
    <WorkspaceExplorerPane workspace="/workspace/ruxex" readDirectory={readDirectory} readFile={readFile} />
  </div>
);

export const Empty: Story = () => (
  <div className="h-[32rem] w-96 overflow-hidden rounded-box border border-base-300">
    <WorkspaceExplorerPane workspace="/workspace/empty" readDirectory={readDirectory} />
  </div>
);
