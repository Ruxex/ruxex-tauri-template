import type { Story } from "@ladle/react";
import { PercentageBar } from "./PercentageBar";

export default { title: "Base / Common / Percentage Bar" };

export const ProviderQuota: Story = () => (
  <div className="max-w-md bg-base-100 p-4 text-base-content">
    <PercentageBar label="Current window" percentage={68} value="$16 / $50" valueLabel="Used" />
  </div>
);
