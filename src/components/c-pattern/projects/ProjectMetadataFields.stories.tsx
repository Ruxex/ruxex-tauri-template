import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";

import { DEFAULT_PROJECT_METADATA } from "../../a-element/projects/project-metadata";
import { ProjectMetadataFields } from "./ProjectMetadataFields";

export default { title: "C Pattern / Projects / Project Metadata Fields" };

export const Editable: Story = () => {
  const [value, setValue] = useState(DEFAULT_PROJECT_METADATA);
  return <ProjectMetadataFields onChange={setValue} value={value} />;
};
