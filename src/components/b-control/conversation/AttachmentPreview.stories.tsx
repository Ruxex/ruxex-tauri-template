import type { Story } from "@ruxex/component-catalog";

import { AttachmentPreview } from "./AttachmentPreview";

export default { title: "B Control / Conversation / Attachment Preview" };

export const Selected: Story = () => (
  <AttachmentPreview
    disabled={false}
    attachment={{
      path: "/catalog/design-preview.png",
      name: "design-preview.png",
      isImage: true,
      previewUrl: "data:image/png;base64,Y2F0YWxvZw==",
    }}
    onRemove={() => undefined}
  />
);

export const Disabled: Story = () => (
  <AttachmentPreview
    disabled
    attachment={{
      path: "/catalog/design-preview.png",
      name: "design-preview.png",
      isImage: true,
      previewUrl: "data:image/png;base64,Y2F0YWxvZw==",
    }}
    onRemove={() => undefined}
  />
);
