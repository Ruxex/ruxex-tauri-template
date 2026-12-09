import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { WorkbenchBackgroundCardView } from "./WorkbenchBackgroundCardView";

export default { title: "C Pattern / Settings / Workbench Background Card" };

function Example({ initialPath = null }: { initialPath?: string | null }) {
  const [path, setPath] = useState(initialPath);
  return (
    <WorkbenchBackgroundCardView
      imagePath={path}
      busy={false}
      canSelect
      error={null}
      selectImage={() => setPath("/workspace/background.png")}
      removeImage={() => setPath(null)}
    />
  );
}
export const NoImage: Story = () => <Example />;
export const SelectedImage: Story = () => <Example initialPath="/workspace/background.png" />;
export const Browser: Story = () => (
  <WorkbenchBackgroundCardView
    imagePath={null}
    busy={false}
    canSelect={false}
    error={null}
    selectImage={() => undefined}
    removeImage={() => undefined}
  />
);
export const Unavailable: Story = () => (
  <WorkbenchBackgroundCardView
    imagePath="/workspace/missing.png"
    busy={false}
    canSelect
    error="The selected image could not be loaded."
    selectImage={() => undefined}
    removeImage={() => undefined}
  />
);
