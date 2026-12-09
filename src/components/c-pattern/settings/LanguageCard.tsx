import { useTranslation } from "react-i18next";
import { GlobeAltIcon } from "@heroicons/react/24/outline";

import type { UiLanguage } from "@/app/ui-preferences";
import { FormFieldRow } from "@/components/a-element/common/FormFieldRow";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";

const LANGUAGE_NAMES: Readonly<Record<Exclude<UiLanguage, "system">, string>> = {
  en: "English",
  ja: "日本語",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  it: "Italiano",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  ko: "한국어",
  hi: "हिन्दी",
  id: "Bahasa Indonesia",
  tr: "Türkçe",
  nl: "Nederlands",
  ar: "العربية",
};

export function LanguageCard({
  language,
  onLanguageChange,
}: {
  language: UiLanguage;
  onLanguageChange: (language: UiLanguage) => void;
}) {
  const { t } = useTranslation("settings");
  return (
    <SettingsPanel icon={GlobeAltIcon} title={t("settings:language")}>
      <div className="text-sm">
        <FormFieldRow controlId="settings-language" label={t("settings:language")}>
          <select
            aria-label={t("settings:language")}
            className="select select-bordered select-sm w-full max-w-sm justify-self-end max-sm:max-w-none"
            id="settings-language"
            value={language}
            onChange={(event) => onLanguageChange(event.target.value as UiLanguage)}
          >
            <option value="system">{t("settings:systemDefault")}</option>
            {Object.entries(LANGUAGE_NAMES).map(([value, name]) => (
              <option key={value} lang={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </FormFieldRow>
      </div>
    </SettingsPanel>
  );
}
