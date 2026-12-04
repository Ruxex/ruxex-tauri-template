import { createInstance, type Resource } from "i18next";
import { initReactI18next } from "react-i18next";

import type { UiLanguage } from "./ui-preferences";

export const UI_LOCALES = [
  "en",
  "ja",
  "zh-Hans",
  "zh-Hant",
  "es",
  "fr",
  "de",
  "it",
  "pt-BR",
  "ru",
  "ko",
  "hi",
  "id",
  "tr",
  "nl",
  "ar",
] as const;

export type UiLocale = (typeof UI_LOCALES)[number];
const RTL_LOCALES = new Set<UiLocale>(["ar"]);

// Eager imports keep every namespace available before the router renders.
// New UI-area catalogs are picked up without a second namespace registry.
const catalogs = import.meta.glob("../locales/*/*.json", {
  eager: true,
  import: "default",
});
const resources: Resource = Object.fromEntries(UI_LOCALES.map((locale) => [locale, {}]));
for (const [path, messages] of Object.entries(catalogs)) {
  const [, language, namespace] = path.match(/\/locales\/([^/]+)\/([^/]+)\.json$/) ?? [];
  if (language && namespace && UI_LOCALES.includes(language as UiLocale)) {
    resources[language][namespace] = messages as Resource[string][string];
  }
}

export const i18n = createInstance();
void i18n.use(initReactI18next).init({
  resources,
  lng: "en",
  fallbackLng: "en",
  supportedLngs: [...UI_LOCALES],
  ns: Object.keys(resources.en),
  defaultNS: "common",
  initAsync: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export function resolveUiLanguage(
  language: UiLanguage,
  systemLanguage = typeof navigator !== "undefined" ? navigator.language : "",
): UiLocale {
  if (language !== "system") return language;
  try {
    const locale = Intl.getCanonicalLocales(systemLanguage)[0];
    if (!locale) return "en";
    const exact = UI_LOCALES.find((supported) => supported.toLowerCase() === locale.toLowerCase());
    if (exact) return exact;
    const languageCode = new Intl.Locale(locale).language;
    if (languageCode === "zh") {
      return new Intl.Locale(locale).maximize().script === "Hant" ? "zh-Hant" : "zh-Hans";
    }
    if (languageCode === "pt") return "pt-BR";
    return UI_LOCALES.find((supported) => supported.toLowerCase() === languageCode) ?? "en";
  } catch {
    return "en";
  }
}

export function uiLocale(language: UiLanguage): UiLocale {
  return resolveUiLanguage(language);
}

export function currentUiLocale(): UiLocale {
  return UI_LOCALES.find((locale) => locale.toLowerCase() === i18n.language?.toLowerCase()) ?? "en";
}

export function uiDirection(language: UiLanguage): "ltr" | "rtl" {
  return RTL_LOCALES.has(resolveUiLanguage(language)) ? "rtl" : "ltr";
}

// Retain the existing call-site contract until the settings migration.
export type UiTranslationKey = "quickPanelWaylandUnavailable";

const legacyKeys: Record<UiTranslationKey, string> = {
  quickPanelWaylandUnavailable: "waylandUnavailable",
};

export function translateUi(key: UiTranslationKey, language: UiLanguage): string {
  return i18n.t(legacyKeys[key], {
    ns: "quickPanel",
    lng: resolveUiLanguage(language),
  });
}
