import { type ArtifactActions, useArtifactPreview } from "@/app/useArtifactPreview";
import type { ArtifactPreviewData } from "@/platform/native";
import { ArtifactPreviewView } from "./ArtifactPreviewView";

type ArtifactPreviewProps = {
  path: string;
  loadPreview?: (path: string) => Promise<ArtifactPreviewData>;
  actions?: ArtifactActions;
};
export function ArtifactPreview({ path, loadPreview, actions }: ArtifactPreviewProps) {
  const state = useArtifactPreview(path, loadPreview, actions);
  return <ArtifactPreviewView {...state} />;
}
