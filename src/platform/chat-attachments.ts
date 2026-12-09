import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";

export async function chooseChatAttachmentPaths(): Promise<string[]> {
  const selected = await open({ multiple: true, directory: false });
  if (selected === null) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export function storeChatAttachment(workspace: string, sourcePath: string): Promise<string> {
  return invoke<string>("store_chat_attachment", { workspace, sourcePath });
}
