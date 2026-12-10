import type { Story } from "@ruxex/component-catalog";
import { PercentageBar } from "./PercentageBar";

type Args = { percentage: number };
export default {
  title: "A Element / Settings / Percentage Bar",
  controls: { percentage: { type: "number", default: 68 } },
};

export const ProviderQuota: Story<Args> = ({ percentage }) => (
  <PercentageBar label="Current window" percentage={percentage} value="$16 / $50" valueLabel="Used" />
);
export const LongLabel: Story<Args> = ({ percentage }) => (
  <PercentageBar
    label="Monthly provider usage for the current billing period"
    percentage={percentage}
    value="1,234 / 5,000"
    valueLabel="Requests"
  />
);
