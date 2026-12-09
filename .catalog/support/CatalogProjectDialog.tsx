import { type FormEvent, useState } from "react";
import { NewProjectDialogView } from "@/components/c-pattern/projects/NewProjectDialogView";
import { DEFAULT_PROJECT_METADATA, type ProjectMetadata } from "@/components/a-element/projects/project-metadata";

export function CatalogProjectDialog({ onClose, onCreated, onCreate, initialName = "", initialRoot = "", initiallyInvalid = false }: {
  onClose: () => void; onCreated?: (id: string) => void; onCreate?: (project: { id: string; name: string; root: string; metadata: ProjectMetadata }) => void; initialName?: string; initialRoot?: string; initiallyInvalid?: boolean;
}) {
  const [name, setName] = useState(initialName);
  const [root, setRoot] = useState(initialRoot);
  const [metadata, setMetadata] = useState<ProjectMetadata>(DEFAULT_PROJECT_METADATA);
  const [nameValidationError, setNameValidationError] = useState(initiallyInvalid);
  const [rootSelectionError, setRootSelectionError] = useState<string | null>(null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) { setNameValidationError(true); return; }
    const id = "project-created";
    onCreate?.({ id, name: name.trim(), root, metadata });
    onCreated?.(id);
    onClose();
  }
  return <NewProjectDialogView open onClose={onClose} name={name} setName={setName} root={root} setRoot={setRoot}
    metadata={metadata} setMetadata={setMetadata} nameValidationError={nameValidationError}
    setNameValidationError={setNameValidationError} rootSelectionError={rootSelectionError}
    setRootSelectionError={setRootSelectionError} handleSelectRoot={async () => setRoot("/workspace/example")}
    handleSubmit={handleSubmit} canCreate isPending={false} isError={false} error={null} />;
}
