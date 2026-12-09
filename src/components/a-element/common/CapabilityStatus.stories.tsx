import type { Story } from "@ruxex/component-catalog";
import { CapabilityStatus } from "./CapabilityStatus";

export default { title: "A Element / Common / Capability Status" };

export const Enabled: Story = () => <CapabilityStatus label="Available" state="enabled" />;
export const Disabled: Story = () => <CapabilityStatus label="Disabled" state="disabled" />;
export const Unsupported: Story = () => <CapabilityStatus label="Unsupported" state="unsupported" />;
