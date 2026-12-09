import { useWorkbenchBackground } from "@/app/useWorkbenchBackground";
import { WorkbenchBackgroundCardView } from "./WorkbenchBackgroundCardView";

export function WorkbenchBackgroundCard({
  imagePath,
  onImagePathChange,
}: {
  imagePath: string | null;
  onImagePathChange: (path: string | null) => void;
}) {
  const background = useWorkbenchBackground(imagePath, onImagePathChange);
  return <WorkbenchBackgroundCardView imagePath={imagePath} {...background} />;
}
