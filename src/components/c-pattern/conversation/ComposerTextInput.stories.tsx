import type { Story } from "@ruxex/component-catalog";
import { ComposerTextInput } from "./ComposerTextInput";

export default { title: "C Pattern / Conversation / Composer Text Input" };

export const Empty: Story = () => (
  <div className="max-w-3xl rounded-box border border-base-300 bg-base-100 p-4">
    <ComposerTextInput
      attachments={[]}
      disabled={false}
      onChange={() => undefined}
      onEditorReady={() => undefined}
      onKeyDown={() => undefined}
      onRemoveAttachment={() => undefined}
      placeholder="Write a message…"
      value=""
    />
  </div>
);
