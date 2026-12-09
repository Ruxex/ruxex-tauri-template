import type { Story } from "@ruxex/component-catalog";

import { CatalogDialogTrigger } from "../../../../.catalog/support/CatalogDialogTrigger";
import { DialogShell } from "./DialogShell";

export default { title: "B Control / Common / Dialog Shell" };

export const Open: Story = () => (
  <CatalogDialogTrigger
    renderDialog={(onClose) => (
      <DialogShell open onClose={onClose} title="Create project">
        <p className="py-4 text-sm">A deterministic dialog preview.</p>
      </DialogShell>
    )}
  />
);
