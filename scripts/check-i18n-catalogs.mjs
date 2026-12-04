import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(dirname(fileURLToPath(import.meta.url)), "../src/locales");
const supportedLocales = [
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
];
const issues = [];

function loadCatalogs(locale) {
  const catalogs = new Map();
  for (const name of readdirSync(join(root, locale)).sort()) {
    if (!name.endsWith(".json")) continue;
    const namespace = name.slice(0, -5);
    const messages = JSON.parse(readFileSync(join(root, locale, name), "utf8"));
    catalogs.set(namespace, flattenMessages(messages, `${locale}/${namespace}`));
  }
  return catalogs;
}

function flattenMessages(messages, location, prefix = "", result = new Map()) {
  if (!messages || typeof messages !== "object" || Array.isArray(messages)) {
    issues.push(`${location}: invalid catalog object`);
    return result;
  }
  for (const [key, message] of Object.entries(messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (message && typeof message === "object" && !Array.isArray(message)) {
      flattenMessages(message, location, path, result);
    } else {
      result.set(path, message);
      if (typeof message !== "string") {
        issues.push(`${location}: invalid message: ${path}`);
      } else if (!message.trim()) {
        issues.push(`${location}: empty message: ${path}`);
      }
    }
  }
  return result;
}

function interpolationNames(message) {
  return [...new Set(
    [...message.matchAll(/{{-?\s*([^},]+)(?:,[^}]+)?}}/g)].map((match) => match[1].trim()),
  )].sort().join(",");
}

try {
  const english = loadCatalogs("en");
  const availableLocales = readdirSync(root).filter((name) => name !== "en").sort();
  const localesToValidate = process.argv[2]
    ? availableLocales
    : supportedLocales.filter((locale) => locale !== "en");
  if (english.size === 0) issues.push("en: no catalog namespaces found");
  for (const locale of localesToValidate) {
    let catalogs;
    try {
      catalogs = loadCatalogs(locale);
    } catch {
      issues.push(`${locale}: missing locale catalog directory`);
      continue;
    }
    for (const [namespace, source] of english) {
      const translation = catalogs.get(namespace);
      if (!translation) {
        issues.push(`${locale}: missing namespace: ${namespace}`);
        continue;
      }
      for (const [key, message] of source) {
        if (!translation.has(key)) {
          issues.push(`${locale}/${namespace}: missing key: ${key}`);
        } else if (
          typeof message === "string" &&
          typeof translation.get(key) === "string" &&
          interpolationNames(message) !== interpolationNames(translation.get(key))
        ) {
          issues.push(`${locale}/${namespace}: interpolation mismatch: ${key}`);
        }
      }
      for (const key of translation.keys()) {
        if (!source.has(key)) issues.push(`${locale}/${namespace}: extra key: ${key}`);
      }
    }
    for (const namespace of catalogs.keys()) {
      if (!english.has(namespace)) issues.push(`${locale}: extra namespace: ${namespace}`);
    }
  }
  if (issues.length) {
    console.error(issues.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(`Validated ${localesToValidate.length} locale catalogs across ${english.size} namespaces.`);
  }
} catch (error) {
  console.error(`Cannot validate catalogs: ${error.message}`);
  process.exitCode = 1;
}
