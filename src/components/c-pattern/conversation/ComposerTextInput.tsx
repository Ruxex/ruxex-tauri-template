import type { KeyboardEventHandler } from "react";

import type { SlashCommandToken } from "../../b-control/conversation/slash-command";
import { AttachmentPreview } from "@/components/b-control/conversation/AttachmentPreview";
import type { ChatAttachment } from "@/components/b-control/conversation/useChatAttachments";
import { ComposerMessageInput } from "../../b-control/conversation/ComposerMessageInput";

type ComposerTextInputProps = {
  attachments: ChatAttachment[];
  disabled: boolean;
  onChange: (value: string) => void;
  onEditorReady: (element: HTMLElement) => void;
  onSlashCommandContext?: (input: SlashCommandToken | null, removeToken: (() => void) | null) => void;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  onRemoveAttachment: (path: string) => void;
  placeholder: string;
  value: string;
};

export function ComposerTextInput({
  attachments,
  disabled,
  onChange,
  onEditorReady,
  onSlashCommandContext,
  onKeyDown,
  onRemoveAttachment,
  placeholder,
  value,
}: ComposerTextInputProps) {
  return (
    <>
      <ComposerMessageInput
        disabled={disabled}
        onChange={onChange}
        onEditorReady={onEditorReady}
        onSlashCommandContext={onSlashCommandContext}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        value={value}
      />
      {attachments.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {attachments.map((attachment) => (
            <AttachmentPreview
              attachment={attachment}
              disabled={disabled}
              key={attachment.path}
              onRemove={() => onRemoveAttachment(attachment.path)}
            />
          ))}
        </div>
      )}
    </>
  );
}

export type SelectedComposerSkill = Pick<import("@/protocol").v2.SkillMetadata, "name" | "path" | "interface">;
