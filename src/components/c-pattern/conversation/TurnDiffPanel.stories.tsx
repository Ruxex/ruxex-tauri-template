import type { Story } from "@ruxex/component-catalog";
import { TurnDiffPanel } from "./TurnDiffPanel";

export default { title: "C Pattern / Conversation / Turn Diff Panel" };

const diff = `diff --git a/src/example.ts b/src/example.ts
index 0000000..1111111 100644
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,2 +1,2 @@
-const value = 1;
+const value = 2;
 export { value };
`;
export const ModifiedFile: Story = () => <TurnDiffPanel diff={diff} onSelectFile={() => undefined} />;
