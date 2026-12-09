import type { ReactNode } from "react";

export function FormFieldRow({
  controlId,
  label,
  children,
  compact = false,
}: {
  controlId: string;
  label: string;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="settings-row" data-density={compact ? "compact" : undefined}>
      <label className="label-text" htmlFor={controlId}>
        {label}
      </label>
      {children}
    </div>
  );
}
