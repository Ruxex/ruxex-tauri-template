import { useNewProjectDialog } from "@/app/useNewProjectDialog";
import { NewProjectDialogView } from "./NewProjectDialogView";

type NewProjectDialogProps = {
  initialName?: string;
  initialRoot?: string;
  onClose: () => void;
  onCreated?: (projectId: string) => void;
  open?: boolean;
};

export function NewProjectDialog({
  initialName,
  initialRoot,
  onClose,
  onCreated,
  open = true,
}: NewProjectDialogProps) {
  const form = useNewProjectDialog({ initialName, initialRoot, onClose, onCreated });
  return <NewProjectDialogView open={open} onClose={onClose} {...form} />;
}
