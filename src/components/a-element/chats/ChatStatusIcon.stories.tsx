import type { Story } from "@ruxex/component-catalog";
import { ChatStatusIcon } from "./ChatStatusIcon";

export default { title: "A Element / Chats / Chat Status Icon" };

export const Running: Story = () => <ChatStatusIcon status="running" />;
export const Waiting: Story = () => <ChatStatusIcon status="waiting" />;
export const Completed: Story = () => <ChatStatusIcon status="completed" />;
export const Failed: Story = () => <ChatStatusIcon status="failed" />;
export const Stopped: Story = () => <ChatStatusIcon status="stopped" />;
