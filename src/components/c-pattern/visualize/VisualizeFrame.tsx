import { useVisualizeFrame } from "@/app/useVisualizeFrame";
import type { VisualizeReference } from "./visualize-reference";
import { VisualizeFrameView } from "./VisualizeFrameView";

type VisualizeFrameProps = { reference: VisualizeReference; loadHtml?: (path: string) => Promise<string> };
export function VisualizeFrame({ reference, loadHtml }: VisualizeFrameProps) {
  const state = useVisualizeFrame(reference, loadHtml);
  return <VisualizeFrameView reference={reference} state={state} />;
}
