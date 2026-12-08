import type { Story } from "@ruxex/component-catalog";
import { useState, type FormEvent } from "react";
import { CatalogDialogTrigger } from "../../../../.catalog/support/CatalogDialogTrigger";
import { NewProjectDialogView } from "./NewProjectDialogView";
import { DEFAULT_PROJECT_METADATA, type ProjectMetadata } from "./project-metadata";

export default { title: "Composite / Projects / New Project Dialog" };

function ExampleDialog({
  onClose,
  initialName = "",
  initialRoot = "",
  initiallyInvalid = false,
}: {
  onClose: () => void;
  initialName?: string;
  initialRoot?: string;
  initiallyInvalid?: boolean;
}) {
  const [name, setName] = useState(initialName);
  const [root, setRoot] = useState(initialRoot);
  const [metadata, setMetadata] = useState<ProjectMetadata>(DEFAULT_PROJECT_METADATA);
  const [nameValidationError, setNameValidationError] = useState(initiallyInvalid);
  const [rootSelectionError, setRootSelectionError] = useState<string | null>(null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      setNameValidationError(true);
      return;
    }
    onClose();
  }
  return (
    <NewProjectDialogView
      open
      onClose={onClose}
      name={name}
      setName={setName}
      root={root}
      setRoot={setRoot}
      metadata={metadata}
      setMetadata={setMetadata}
      nameValidationError={nameValidationError}
      setNameValidationError={setNameValidationError}
      rootSelectionError={rootSelectionError}
      setRootSelectionError={setRootSelectionError}
      handleSelectRoot={async () => setRoot("/workspace/example")}
      handleSubmit={handleSubmit}
      isPending={false}
      isError={false}
      error={null}
    />
  );
}

export const EmptyForm: Story = () => (
  <CatalogDialogTrigger
    label="Open empty project dialog"
    renderDialog={(onClose) => <ExampleDialog onClose={onClose} />}
  />
);
export const Validation: Story = () => (
  <CatalogDialogTrigger
    label="Open validation dialog"
    renderDialog={(onClose) => <ExampleDialog onClose={onClose} initiallyInvalid />}
  />
);
export const SelectedWorkspace: Story = () => (
  <CatalogDialogTrigger
    label="Open selected workspace dialog"
    renderDialog={(onClose) => (
      <ExampleDialog initialName="Design system" initialRoot="/workspace/design-system" onClose={onClose} />
    )}
  />
);
