import { CheckCircleIcon, ExclamationTriangleIcon } from "@heroicons/react/16/solid";
import { RocketLaunchIcon } from "@heroicons/react/20/solid";
import { useTranslation } from "react-i18next";
import { PercentageBar } from "@/components/a-element/settings/PercentageBar";
import { StateBadge } from "@/components/a-element/common/StateBadge";
import { SettingRow, SettingsPanel } from "../../a-element/settings/SettingsPanel";

type ProviderAccountCardProps = {
  provider: string;
  providerIcon?: string | null;
  authStatus: string;
  account: string;
  dataDirectory: string;
  usage?: import("@/protocol").v2.RateLimitSnapshot | null;
};

export function ProviderAccountCard({
  provider,
  providerIcon,
  authStatus,
  account,
  dataDirectory,
  usage,
}: ProviderAccountCardProps) {
  const { t } = useTranslation("settings");
  return (
    <SettingsPanel icon={RocketLaunchIcon} title={t("settings:providerAndAccount")}>
      <dl className="divide-y divide-base-300 text-sm">
        <SettingRow label={t("settings:provider")}>
          <span className="inline-flex items-center justify-end gap-2">
            {providerIcon && <img alt="" className="size-5 shrink-0 rounded-sm object-contain" src={providerIcon} />}
            <span>{provider}</span>
          </span>
        </SettingRow>
        <SettingRow label={t("settings:auth")}>
          <StateBadge
            icon={authStatus === "authenticated" ? CheckCircleIcon : ExclamationTriangleIcon}
            tone={authStatus === "authenticated" ? "success" : "warning"}
          >
            {authStatus}
          </StateBadge>
        </SettingRow>
        <SettingRow label={t("settings:account")}>{account}</SettingRow>
        <SettingRow label={t("settings:dataDirectory")}>
          <span className="block truncate font-mono text-xs" title={dataDirectory}>
            {dataDirectory}
          </span>
        </SettingRow>
      </dl>
      {usage && <ProviderUsageMeters usage={usage} />}
    </SettingsPanel>
  );
}

function ProviderUsageMeters({ usage }: { usage: import("@/protocol").v2.RateLimitSnapshot }) {
  const { t } = useTranslation("settings");
  const windows = [
    usage.primary && {
      label: t("settings:usagePrimary"),
      remaining: 100 - usage.primary.usedPercent,
      value: `${Math.round(usage.primary.usedPercent)}%`,
      valueLabel: t("settings:used"),
    },
    usage.secondary && {
      label: t("settings:usageSecondary"),
      remaining: 100 - usage.secondary.usedPercent,
      value: `${Math.round(usage.secondary.usedPercent)}%`,
      valueLabel: t("settings:used"),
    },
  ].filter((meter): meter is NonNullable<typeof meter> => Boolean(meter));

  return (
    <div className="space-y-4 border-t border-base-300 px-5 py-4">
      {windows.map((meter) => (
        <PercentageBar
          key={meter.label}
          label={meter.label}
          percentage={meter.remaining}
          value={meter.value}
          valueLabel={meter.valueLabel}
        />
      ))}
      {usage.individualLimit && (
        <PercentageBar
          label={usage.limitName ?? t("settings:individualLimit")}
          percentage={usage.individualLimit.remainingPercent}
          value={`${usage.individualLimit.used} / ${usage.individualLimit.limit}`}
          valueLabel={t("settings:used")}
        />
      )}
    </div>
  );
}
