import { ArrowPathIcon, ChevronDownIcon } from "@heroicons/react/16/solid";
import { useTranslation } from "react-i18next";
import { i18n } from "@/app/i18n";

import { useEffect, useRef, useState } from "react";

import type { ProjectMetadata } from "../../a-element/projects/project-metadata";
import {
  PROJECT_COLOR_OPTIONS,
  PROJECT_ICON_OPTIONS,
  projectColorClassName,
} from "../../a-element/projects/project-metadata";
import { ProjectIcon } from "../../a-element/projects/ProjectIcon";

type ProjectMetadataFieldsProps = {
  value: ProjectMetadata;
  entityLabel?: string;
  onChange: (value: ProjectMetadata) => void;
};

type OpenSelector = "icon" | "color" | null;

type ProjectIconPreviewProps = {
  value: ProjectMetadata;
};

const PROJECT_COLOR_SWATCH_CLASSES: Record<ProjectMetadata["color"], string> = {
  blue: "bg-blue-500",
  indigo: "bg-indigo-500",
  violet: "bg-violet-500",
  fuchsia: "bg-fuchsia-500",
  pink: "bg-pink-500",
  red: "bg-red-500",
  rose: "bg-rose-500",
  orange: "bg-orange-500",
  amber: "bg-amber-500",
  yellow: "bg-yellow-500",
  lime: "bg-lime-500",
  green: "bg-green-500",
  emerald: "bg-emerald-500",
  teal: "bg-teal-500",
  cyan: "bg-cyan-500",
  slate: "bg-slate-500",
};

export function ProjectMetadataFields({
  value,
  entityLabel = i18n.t("projects:project"),
  onChange,
}: ProjectMetadataFieldsProps) {
  const { t } = useTranslation("projects");
  const [openSelector, setOpenSelector] = useState<OpenSelector>(null);
  const iconSelectorRef = useRef<HTMLDivElement>(null);
  const colorSelectorRef = useRef<HTMLDivElement>(null);
  const iconTriggerRef = useRef<HTMLButtonElement>(null);
  const colorTriggerRef = useRef<HTMLButtonElement>(null);
  const selectedIcon = PROJECT_ICON_OPTIONS.find((option) => option.value === value.icon) ?? PROJECT_ICON_OPTIONS[0];
  const selectedColor =
    PROJECT_COLOR_OPTIONS.find((option) => option.value === value.color) ?? PROJECT_COLOR_OPTIONS[0];

  useEffect(() => {
    if (!openSelector) return;

    function handlePointerDown(event: PointerEvent) {
      const activeSelectorRef = openSelector === "icon" ? iconSelectorRef : colorSelectorRef;
      if (!activeSelectorRef.current?.contains(event.target as Node)) {
        setOpenSelector(null);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenSelector(null);
        if (openSelector === "icon") {
          iconTriggerRef.current?.focus();
        } else {
          colorTriggerRef.current?.focus();
        }
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openSelector]);

  return (
    <div className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-3">
      <ProjectIconPreview entityLabel={entityLabel} value={value} selectedIcon={selectedIcon.value} />
      <section aria-label={t("metadataControls", { entity: entityLabel })} className="flex min-w-0 items-center gap-3">
        <div className="form-control min-w-0 flex-1" ref={iconSelectorRef}>
          <div className="relative">
            <button
              aria-expanded={openSelector === "icon"}
              aria-haspopup="menu"
              aria-label={t("iconLabel", {
                entity: entityLabel,
                icon: t(`icons.${selectedIcon.value}`),
              })}
              className="btn min-h-11 w-full justify-center gap-2 border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200"
              ref={iconTriggerRef}
              type="button"
              onClick={() => setOpenSelector((current) => (current === "icon" ? null : "icon"))}
            >
              <span className="flex min-w-0 items-center gap-2">
                <ProjectIcon aria-hidden="true" className="size-5 shrink-0" icon={selectedIcon.value} />
              </span>
              <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
            </button>
            {openSelector === "icon" && (
              <fieldset
                aria-label={t("iconOptions", { entity: entityLabel })}
                className="absolute z-20 mt-2 grid w-full grid-cols-4 gap-2 rounded-xl border border-base-300 bg-base-100 p-2 shadow-lg"
              >
                {PROJECT_ICON_OPTIONS.map((option) => {
                  const selected = value.icon === option.value;
                  return (
                    <button
                      aria-label={t(`icons.${option.value}`)}
                      aria-pressed={selected}
                      className={`btn btn-square ${selected ? "btn-primary" : "btn-ghost"}`}
                      key={option.value}
                      title={t(`icons.${option.value}`)}
                      type="button"
                      onClick={() => {
                        onChange({ ...value, icon: option.value });
                        setOpenSelector(null);
                        iconTriggerRef.current?.focus();
                      }}
                    >
                      <ProjectIcon aria-hidden="true" className="size-5" icon={option.value} />
                    </button>
                  );
                })}
              </fieldset>
            )}
          </div>
        </div>

        <div className="form-control min-w-0 flex-1" ref={colorSelectorRef}>
          <div className="relative">
            <button
              aria-expanded={openSelector === "color"}
              aria-haspopup="menu"
              aria-label={t("colorLabel", {
                entity: entityLabel,
                color: t(`colors.${selectedColor.value}`),
              })}
              className="btn min-h-11 w-full justify-center gap-2 border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200"
              ref={colorTriggerRef}
              type="button"
              onClick={() => setOpenSelector((current) => (current === "color" ? null : "color"))}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`size-3 shrink-0 rounded-full ${PROJECT_COLOR_SWATCH_CLASSES[selectedColor.value]}`}
                />
              </span>
              <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
            </button>
            {openSelector === "color" && (
              <fieldset
                aria-label={t("colorOptions", { entity: entityLabel })}
                className="absolute z-20 mt-2 grid w-full grid-cols-4 gap-2 rounded-xl border border-base-300 bg-base-100 p-2 shadow-lg"
              >
                {PROJECT_COLOR_OPTIONS.map((option) => {
                  const selected = value.color === option.value;
                  return (
                    <button
                      aria-label={t(`colors.${option.value}`)}
                      aria-pressed={selected}
                      className={`btn btn-square ${selected ? "bg-base-200 ring-2 ring-primary" : "btn-ghost"}`}
                      key={option.value}
                      title={t(`colors.${option.value}`)}
                      type="button"
                      onClick={() => {
                        onChange({ ...value, color: option.value });
                        setOpenSelector(null);
                        colorTriggerRef.current?.focus();
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className={`size-3 shrink-0 rounded-full ${PROJECT_COLOR_SWATCH_CLASSES[option.value]}`}
                      />
                    </button>
                  );
                })}
              </fieldset>
            )}
          </div>
        </div>
        <button
          aria-label={t("randomizeMetadata")}
          className="btn btn-square btn-ghost min-h-11 min-w-11 shrink-0"
          title={t("randomizeMetadata")}
          type="button"
          onClick={() => {
            const icons = PROJECT_ICON_OPTIONS.filter((option) => option.value !== value.icon);
            const colors = PROJECT_COLOR_OPTIONS.filter((option) => option.value !== value.color);
            const icon = icons[Math.floor(Math.random() * icons.length)];
            const color = colors[Math.floor(Math.random() * colors.length)];
            onChange({ ...value, icon: icon.value, color: color.value });
          }}
        >
          <ArrowPathIcon aria-hidden="true" className="size-4" />
        </button>
      </section>
    </div>
  );
}

function ProjectIconPreview({
  entityLabel,
  value,
  selectedIcon,
}: ProjectIconPreviewProps & {
  entityLabel: string;
  selectedIcon: ProjectMetadata["icon"];
}) {
  const { t } = useTranslation("projects");
  return (
    <span
      aria-label={t("entityPreview", { entity: entityLabel })}
      className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${projectColorClassName(value.color)}`}
      role="img"
    >
      <ProjectIcon aria-hidden="true" className="size-6" icon={selectedIcon} />
    </span>
  );
}
