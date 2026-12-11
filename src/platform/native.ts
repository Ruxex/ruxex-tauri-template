import { invoke, isTauri } from "@tauri-apps/api/core";
import type { FsReadDirectoryEntry } from "@/protocol/generated/v2/FsReadDirectoryEntry";

export type WorkspaceExplorerFile = {
  dataBase64: string;
  tooLarge: boolean;
};

export type QuickPanelShortcutSettings = {
  shortcut: string;
  defaultShortcut: string;
};

export type ArtifactPreviewData = {
  mimeType: "image/svg+xml";
  dataUrl: string;
  format: "xlsx" | "docx" | "pptx" | "pdf";
  sheets: number;
  rows: number;
  columns: number;
  byteSize: number;
  pages: ArtifactPreviewPage[];
  diagnostics: string[];
};

export type ArtifactPreviewPage = {
  label: string;
  dataUrl: string;
  width: number;
  height: number;
  diagnostics: string[];
};

export type GoblinSettings = {
  enabled: boolean;
  forceFullAccess: boolean;
  devInstructions: boolean;
  highReasoningEffort: boolean;
  defaultSkillModes: Record<string, GoblinDefaultSkillMode>;
};
export type GoblinDefaultSkillMode = "forceOn" | "forceOff";
export type GoblinSettingsPatch = Partial<GoblinSettings>;
export const DEFAULT_GOBLIN_SETTINGS: GoblinSettings = {
  enabled: false,
  forceFullAccess: true,
  devInstructions: true,
  highReasoningEffort: true,
  defaultSkillModes: {
    "browser-control": "forceOff",
    "web-browsing": "forceOn",
    "office-documents": "forceOn",
    "office-pdf": "forceOn",
    "office-presentations": "forceOn",
    "office-spreadsheets": "forceOn",
    imagegen: "forceOn",
    "review-agent": "forceOn",
    "skill-creator": "forceOff",
    "skill-installer": "forceOff",
    "plugin-creator": "forceOff",
  },
};
export type ProviderInstructionDelivery = "developerMessage" | "baseInstructions";

export function previewArtifact(path: string): Promise<ArtifactPreviewData> {
  return invoke<ArtifactPreviewData>("preview_artifact", { path });
}

export function openArtifact(path: string): Promise<void> {
  return invoke("open_artifact", { path });
}

export function openWorkspaceInEditor(workspace: string, editorCommand: string): Promise<void> {
  return invoke("open_workspace_in_editor", { workspace, editorCommand });
}

export function openWorkspaceFolder(workspace: string): Promise<void> {
  return invoke("open_workspace_folder", { workspace });
}

export function detectEditorCommand(): Promise<string | null> {
  return invoke<string | null>("detect_editor_command");
}

export function saveArtifact(path: string, destination: string): Promise<string> {
  return invoke<string>("save_artifact", { path, destination });
}

export function readImageFile(path: string): Promise<string> {
  return invoke<string>("read_image_file", { path });
}

export function readWorkspaceExplorerDirectory(workspace: string, path: string): Promise<FsReadDirectoryEntry[]> {
  return invoke<FsReadDirectoryEntry[]>("workspace_explorer_read_directory", { workspace, path });
}

export function readWorkspaceExplorerFile(workspace: string, path: string): Promise<WorkspaceExplorerFile> {
  return invoke<WorkspaceExplorerFile>("workspace_explorer_read_file", { workspace, path });
}

export function readVisualizationFile(path: string): Promise<string> {
  return invoke<string>("read_visualization_file", { path });
}

export function readMarketplaceAsset(url: string): Promise<string> {
  return invoke<string>("read_marketplace_asset", { url });
}

export function readLocalMarketplaceAsset(path: string): Promise<string> {
  return invoke<string>("read_local_marketplace_asset", { path });
}

export function openBrowserWindow(url: string): Promise<void> {
  return invoke("open_browser_window", { url });
}

export function closeQuickPanel(): Promise<void> {
  return invoke("close_quick_panel");
}

export function readQuickPanelShortcut(): Promise<QuickPanelShortcutSettings> {
  return invoke<QuickPanelShortcutSettings>("quick_panel_shortcut_read");
}

export function updateQuickPanelShortcut(shortcut: string): Promise<QuickPanelShortcutSettings> {
  return invoke<QuickPanelShortcutSettings>("quick_panel_shortcut_update", {
    shortcut,
  });
}

export function readSystemPrompt(): Promise<string> {
  return isTauri() ? invoke<string>("system_prompt_read") : Promise.resolve("");
}

export function updateSystemPrompt(prompt: string): Promise<void> {
  if (!isTauri()) return Promise.reject(new Error("System prompt settings require the desktop app."));
  return invoke<void>("system_prompt_update", { prompt });
}

export function readGoblinSettings(): Promise<GoblinSettings> {
  return isTauri() ? invoke<GoblinSettings>("goblin_settings_read") : Promise.resolve(DEFAULT_GOBLIN_SETTINGS);
}

export function updateGoblinSettings(patch: GoblinSettingsPatch): Promise<GoblinSettings> {
  if (!isTauri()) return Promise.reject(new Error("Goblin settings require the desktop app."));
  return invoke<GoblinSettings>("goblin_settings_update", { patch });
}

export function readGoblinThreadMarker(threadId: string): Promise<boolean> {
  return isTauri() ? invoke<boolean>("goblin_thread_is_marked", { threadId }) : Promise.resolve(false);
}

export function markGoblinThread(threadId: string): Promise<void> {
  if (!isTauri()) return Promise.reject(new Error("Goblin threads require the desktop app."));
  return invoke<void>("goblin_thread_mark", { threadId });
}

export function readProviderInstructionDelivery(): Promise<ProviderInstructionDelivery> {
  return isTauri()
    ? invoke<ProviderInstructionDelivery>("provider_instruction_delivery")
    : Promise.resolve("baseInstructions");
}
