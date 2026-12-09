import type { Story } from "@ruxex/component-catalog";
import { CatalogDialogTrigger } from "../../../../.catalog/support/CatalogDialogTrigger";
import { CatalogProjectDialog } from "../../../../.catalog/support/CatalogProjectDialog";

export default { title: "C Pattern / Projects / New Project Dialog" };

export const EmptyForm: Story = () => (
  <CatalogDialogTrigger
    label="Open empty project dialog"
    renderDialog={(onClose) => <CatalogProjectDialog onClose={onClose} />}
  />
);
export const Validation: Story = () => (
  <CatalogDialogTrigger
    label="Open validation dialog"
    renderDialog={(onClose) => <CatalogProjectDialog onClose={onClose} initiallyInvalid />}
  />
);
export const SelectedWorkspace: Story = () => (
  <CatalogDialogTrigger
    label="Open selected workspace dialog"
    renderDialog={(onClose) => (
      <CatalogProjectDialog initialName="Design system" initialRoot="/workspace/design-system" onClose={onClose} />
    )}
  />
);
