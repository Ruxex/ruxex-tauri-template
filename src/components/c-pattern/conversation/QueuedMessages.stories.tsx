import type { Story } from "@ruxex/component-catalog";

import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { QueuedMessagesView } from "./QueuedMessagesView";

export default { title: "C Pattern / Conversation / Queued Messages" };

export const Empty: Story = () => (
  <CatalogSurface>
    <QueuedMessagesView submissions={[]} />
  </CatalogSurface>
);

export const WithMessages: Story = () => (
  <CatalogSurface>
    <QueuedMessagesView
      submissions={[
        {
          id: "queued-1",
          input: [
            {
              type: "text",
              text: "Please also check the mobile layout.",
              text_elements: [],
            },
          ],
          clientUserMessageId: "client-queued-1",
        },
        {
          id: "queued-2",
          input: [{ type: "image", url: "https://example.com/catalog.png" }],
          clientUserMessageId: "client-queued-2",
        },
      ]}
    />
  </CatalogSurface>
);
