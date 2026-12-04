import type { ComponentType, ReactNode, SVGProps } from "react";

type SettingsPanelIcon = ComponentType<SVGProps<SVGSVGElement>>;

export function SettingsPanel({
  title,
  titleAddon,
  icon: Icon,
  iconNode,
  decoration,
  action,
  children,
  allowOverflow = false,
  headingLevel = 2,
}: {
  title: string;
  titleAddon?: ReactNode;
  icon?: SettingsPanelIcon;
  iconNode?: ReactNode;
  decoration?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  allowOverflow?: boolean;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";

  return (
    <section
      data-overlay-boundary={allowOverflow ? "" : undefined}
      className={`${allowOverflow ? "overflow-visible" : "overflow-hidden"} relative isolate rounded-box border border-base-300 bg-base-100 shadow-sm`}
    >
      {decoration && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-box">
          {decoration}
        </div>
      )}
      <div className="relative z-10">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-base-300 px-5 py-4">
          <Heading className="flex min-w-0 items-center gap-2 text-lg font-semibold">
            {Icon && <Icon aria-hidden="true" className="size-5 text-primary" />}
            {iconNode && <span className="flex size-5 shrink-0 items-center justify-center">{iconNode}</span>}
            {title}
            {titleAddon}
          </Heading>
          {action && <div className="shrink-0">{action}</div>}
        </div>
        <div className="divide-y divide-base-300">{children}</div>
      </div>
    </section>
  );
}

export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <dt className="min-w-0">{label}</dt>
      <dd className="min-w-0 w-full max-w-full justify-self-end text-right">{children}</dd>
    </div>
  );
}
