import type { Story } from "@ruxex/component-catalog";

import { VisualizeFrame } from "./VisualizeFrame";

export default { title: "C Pattern / Visualize / Visualize Frame" };

export const InlineHtml: Story = () => (
  <VisualizeFrame
    loadHtml={async () =>
      "<main style='padding:2rem'><h1>Local visualization</h1><p>Sandboxed HTML preview</p></main>"
    }
    reference={{ path: "/workspace/visualization.html", mode: "regular" }}
  />
);
