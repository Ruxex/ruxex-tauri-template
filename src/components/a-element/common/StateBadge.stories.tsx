import type { Story } from "@ruxex/component-catalog";
import { StateBadge } from "./StateBadge";

type Args = { label: string };
export default { title: "A Element / Common / State Badge", controls: { label: { type: "text", default: "" } } };

export const Success: Story<Args> = ({ label }) => <StateBadge tone="success">{label || "Connected"}</StateBadge>;
export const Warning: Story<Args> = ({ label }) => (
  <StateBadge tone="warning">{label || "Authentication required"}</StateBadge>
);
export const ErrorState: Story<Args> = ({ label }) => (
  <StateBadge tone="error">{label || "Connection failed"}</StateBadge>
);
export const Info: Story<Args> = ({ label }) => <StateBadge tone="info">{label || "Starting"}</StateBadge>;
export const Neutral: Story<Args> = ({ label }) => (
  <StateBadge tone="neutral">{label || "Status unavailable"}</StateBadge>
);
