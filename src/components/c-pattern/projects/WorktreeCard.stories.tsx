import type { Story } from "@ruxex/component-catalog";

import { WorktreeCard } from "./WorktreeCard";

export default { title: "C Pattern / Projects / Worktree Card" };

export const Repository: Story = () => <WorktreeCard root="/workspace/ruxex" />;
