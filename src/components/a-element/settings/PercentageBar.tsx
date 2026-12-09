import { useTranslation } from "react-i18next";

type PercentageBarProps = {
  label: string;
  percentage: number;
  value: string;
  valueLabel: string;
};

export function PercentageBar({ label, percentage, value, valueLabel }: PercentageBarProps) {
  const { t } = useTranslation("settings");
  const boundedPercentage = Math.max(0, Math.min(100, percentage));
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-medium">{label}</span>
        <span className="shrink-0 font-mono tabular-nums">{Math.round(boundedPercentage)}%</span>
      </div>
      <progress
        aria-label={label}
        aria-valuetext={`${Math.round(boundedPercentage)}% ${t("settings:remaining")}`}
        className="h-2 w-full accent-primary"
        max={100}
        value={boundedPercentage}
      />
      <div className="flex justify-between gap-3 text-xs text-base-content/65">
        <span>{valueLabel}</span>
        <span className="font-mono tabular-nums">{value}</span>
      </div>
    </div>
  );
}
