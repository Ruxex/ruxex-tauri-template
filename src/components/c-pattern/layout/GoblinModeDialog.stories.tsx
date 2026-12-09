import type { Story } from "@ruxex/component-catalog";
import { CatalogDialogTrigger } from "../../../../.catalog/support/CatalogDialogTrigger";
import { GoblinModeDialog } from "./GoblinModeDialog";

export default { title: "C Pattern / Layout / Goblin Mode Dialog" };

export const Enable: Story = () => (
  <CatalogDialogTrigger
    label="Open enable dialog"
    renderDialog={(onClose) => (
      <GoblinModeDialog
        enabled={false}
        forceFullAccess
        isUpdating={false}
        error={null}
        onClose={onClose}
        onConfirm={onClose}
      />
    )}
  />
);
export const Disable: Story = () => (
  <CatalogDialogTrigger
    label="Open disable dialog"
    renderDialog={(onClose) => (
      <GoblinModeDialog
        enabled
        forceFullAccess
        isUpdating={false}
        error={null}
        onClose={onClose}
        onConfirm={onClose}
      />
    )}
  />
);
export const SaveError: Story = () => (
  <CatalogDialogTrigger
    label="Open error dialog"
    renderDialog={(onClose) => (
      <GoblinModeDialog
        enabled={false}
        forceFullAccess
        isUpdating={false}
        error="goblinModeSaveFailed"
        onClose={onClose}
        onConfirm={onClose}
      />
    )}
  />
);
