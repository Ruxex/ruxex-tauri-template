import { useTranslation } from "react-i18next";
import type { ComponentType, ReactNode, SVGProps } from "react";

export function LoadingState({ size = "lg" }: { size?: "sm" | "lg" }) {
  return <span className={`loading loading-spinner loading-${size}`} />;
}

export function LoadingRegion({
  label,
  size = "lg",
  spacing = "normal",
}: {
  label?: string;
  size?: "sm" | "lg";
  spacing?: "normal" | "roomy";
}) {
  const { t } = useTranslation("common");

  return (
    <div
      aria-label={label ?? t("states.loading")}
      className={`flex w-full justify-center ${spacing === "roomy" ? "py-6" : "py-2"}`}
      role="status"
    >
      <LoadingState size={size} />
    </div>
  );
}

export function ErrorState({
  action,
  compact = false,
  children,
}: {
  action?: ReactNode;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`alert alert-error flex flex-wrap items-center justify-between gap-3 ${compact ? "p-2 text-xs" : ""}`}
      role="alert"
    >
      <p className="min-w-0 flex-1">{children}</p>
      {action}
    </div>
  );
}

export function EmptyState({
  action,
  compact = false,
  icon: Icon,
  title,
}: {
  action?: ReactNode;
  compact?: boolean;
  description?: ReactNode;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  title?: ReactNode;
}) {
  return (
    <div
      className={`rounded-xl border border-dashed border-base-300 bg-base-100/50 text-center ${compact ? "px-3 py-4" : "px-6 py-10"}`}
    >
      {Icon && <Icon aria-hidden="true" className={`mx-auto text-base-content/35 ${compact ? "size-6" : "size-8"}`} />}
      <h3 className={`${compact ? "mt-2 text-sm" : "mt-3"} font-semibold`}>{title}</h3>
      {action && <div className={compact ? "mt-2" : "mt-4"}>{action}</div>}
    </div>
  );
}
