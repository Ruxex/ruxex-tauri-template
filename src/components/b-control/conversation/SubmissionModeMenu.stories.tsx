import type { Story } from "@ruxex/component-catalog";
import { SubmissionModeMenu } from "./SubmissionModeMenu";

export default { title: "B Control / Conversation / Submission Mode Menu" };

export const ReadyToSend: Story = () => (
  <div className="bg-base-200 p-4">
    <SubmissionModeMenu activeTurnId={null} disabled={false} mode="send" onModeChange={() => undefined} />
  </div>
);

export const ActiveTurn: Story = () => (
  <div className="bg-base-200 p-4">
    <SubmissionModeMenu activeTurnId="turn-catalog" disabled={false} mode="steer" onModeChange={() => undefined} />
  </div>
);

export const Disabled: Story = () => (
  <div className="bg-base-200 p-4">
    <SubmissionModeMenu activeTurnId="turn-catalog" disabled mode="send" onModeChange={() => undefined} />
  </div>
);
