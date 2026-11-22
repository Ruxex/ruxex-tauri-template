import { ArtifactToolError } from "../a1-range.mjs";
import { presentationColorTokens } from "../presentation-color-tokens.mjs";
import { defaultThemeColors } from "./constants.mjs";

export class PresentationTheme {
  constructor(config = {}) {
    this.defaultFont = typeof config.defaultFont === "string" && config.defaultFont ? config.defaultFont : "Arial";
    this._colorScheme = config.colorScheme ? structuredClone(config.colorScheme) : { name: "Ruxex Default", themeColors: { ...defaultThemeColors } };
  }
  get colorScheme() { return structuredClone(this._colorScheme); }
  set colorScheme(value) {
    const required = Object.keys(defaultThemeColors);
    if (!value || typeof value.name !== "string" || !value.themeColors || typeof value.themeColors !== "object" || required.some((key) => value.themeColors[key] === undefined)) {
      throw new ArtifactToolError("invalid_theme", "colorScheme requires a name and a complete themeColors map");
    }
    this._colorScheme = structuredClone(value);
  }
  get hexColorMap() { return Object.fromEntries(Object.entries(this._colorScheme.themeColors).map(([name, value]) => [name, typeof value === "string" ? value : value?.color])); }
}

export function renderedThemeColor(color, presentation) {
  const resolved = resolveColorSpec(color, presentation.theme);
  const match = /^#?([0-9a-f]{6})$/i.exec(resolved.color);
  if (match && resolved.opacity < 1) {
    const value = match[1];
    const channels = [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
    return `rgba(${channels.join(",")},${resolved.opacity})`;
  }
  return resolved.color;
}

export function resolvePresentationColor(color, theme) {
  return resolveColorSpec(color, theme).color;
}

export function resolveColorSpec(color, theme) {
  if (color === "transparent") return { color: "#000000", opacity: 0 };
  if (color && typeof color === "object" && !Array.isArray(color)) {
    const normalized = normalizeColorConfig(color);
    const themeKey = normalized.type === "theme" ? normalized.value : undefined;
    let value = themeKey ? (theme?.hexColorMap?.[themeKey] ?? defaultThemeColors[themeKey]) : `#${normalized.value.toUpperCase()}`;
    let opacity = 1;
    const transform = normalized.transform ?? {};
    if (transform.lighten !== undefined) {
      const amount = transform.lighten > 1 ? transform.lighten / 100 : transform.lighten;
      value = adjustPresentationLightness(value, amount);
    }
    if (transform.darken !== undefined) {
      const amount = transform.darken > 1 ? transform.darken / 100 : transform.darken;
      value = adjustPresentationLightness(value, -amount);
    }
    if (transform.opacity !== undefined) opacity = Math.min(1, Math.max(0, transform.opacity > 1 ? transform.opacity / 100 : transform.opacity));
    return { color: value, opacity };
  }
  if (typeof color !== "string") throw new ArtifactToolError("invalid_color", "presentation colors must be strings or rgb/theme color configs");
  const input = color.trim();
  const cssColor = parseCssColor(input);
  if (cssColor) return cssColor;
  const opacityMatch = /^(.*?)(?:\/(\d+(?:\.\d+)?)(%)?)$/.exec(input);
  const token = opacityMatch?.[1] ?? input;
  let modifierMatch = /^(.*?)([+-]\d+(?:\.\d+)?%?)$/.exec(token);
  if (modifierMatch && theme?.hexColorMap?.[modifierMatch[1]] === undefined &&
    presentationColorTokens[modifierMatch[1]] === undefined && !/^#?[0-9a-f]{6}$/i.test(modifierMatch[1])) modifierMatch = null;
  const base = modifierMatch?.[1] ?? token;
  const modifier = modifierMatch ? Number(modifierMatch[2].replace("%", "")) : 0;
  const lightnessDelta = Math.abs(modifier) <= 1 ? modifier : modifier / 100;
  const rawOpacity = opacityMatch ? Number(opacityMatch[2]) : 100;
  const opacity = opacityMatch ? Math.min(1, Math.max(0, rawOpacity / (opacityMatch[3] || rawOpacity > 1 ? 100 : 1))) : 1;
  const themed = theme?.hexColorMap?.[base];
  const resolved = typeof themed === "string" ? themed : presentationColorTokens[base] ?? base;
  return { color: modifierMatch ? adjustPresentationLightness(resolved, lightnessDelta) : resolved, opacity };
}

function parseCssColor(value) {
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(value);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) digits = [...digits].map((digit) => `${digit}${digit}`).join("");
    const opacity = digits.length === 8 ? Number.parseInt(digits.slice(6), 16) / 255 : 1;
    return { color: `#${digits.slice(0, 6).toUpperCase()}`, opacity };
  }
  const functionMatch = /^(rgba?)\((.*)\)$/i.exec(value);
  if (!functionMatch) return undefined;
  const body = functionMatch[2].trim();
  const slashParts = body.split("/");
  if (slashParts.length > 2) return undefined;
  const channelText = slashParts[0].trim();
  const channels = channelText.includes(",")
    ? channelText.split(",").map((part) => part.trim())
    : channelText.split(/\s+/).filter(Boolean);
  if (channels.length !== 3 && channels.length !== 4) return undefined;
  const alphaText = slashParts[1]?.trim() ?? (channels.length === 4 ? channels.pop() : undefined);
  const parsed = channels.map((channel) => {
    const percent = channel.endsWith("%");
    const number = Number.parseFloat(channel);
    if (!Number.isFinite(number)) return undefined;
    return Math.round(Math.max(0, Math.min(percent ? 100 : 255, number)) * (percent ? 2.55 : 1));
  });
  if (parsed.some((part) => part === undefined)) return undefined;
  const opacity = alphaText === undefined ? 1 : Math.max(0, Math.min(1, Number.parseFloat(alphaText) / (alphaText.endsWith("%") ? 100 : 1)));
  if (!Number.isFinite(opacity)) return undefined;
  return { color: `#${parsed.map((part) => part.toString(16).padStart(2, "0")).join("").toUpperCase()}`, opacity };
}

function adjustPresentationLightness(color, delta) {
  const match = /^#?([0-9a-f]{6})$/i.exec(color);
  if (!match || delta === 0) return color;
  const [r, g, b] = [0, 2, 4].map((offset) => Number.parseInt(match[1].slice(offset, offset + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const range = max - min;
  let hue = 0;
  let saturation = 0;
  if (range !== 0) {
    saturation = range / (1 - Math.abs(2 * lightness - 1));
    if (max === r) hue = ((g - b) / range) % 6;
    else if (max === g) hue = (b - r) / range + 2;
    else hue = (r - g) / range + 4;
    hue = ((hue * 60) % 360 + 360) % 360;
  }
  const nextLightness = Math.min(1, Math.max(0, lightness + delta));
  const chroma = (1 - Math.abs(2 * nextLightness - 1)) * saturation;
  const section = hue / 60;
  const secondary = chroma * (1 - Math.abs(section % 2 - 1));
  const [primeR, primeG, primeB] = section < 1 ? [chroma, secondary, 0]
    : section < 2 ? [secondary, chroma, 0]
      : section < 3 ? [0, chroma, secondary]
        : section < 4 ? [0, secondary, chroma]
          : section < 5 ? [secondary, 0, chroma]
            : [chroma, 0, secondary];
  const matchLightness = nextLightness - chroma / 2;
  return `#${[primeR, primeG, primeB].map((value) => Math.round((value + matchLightness) * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function normalizeColorConfig(color) {
  if (typeof color === "string") return color;
  if (!color || typeof color !== "object" || Array.isArray(color) || !["rgb", "theme"].includes(color.type) || typeof color.value !== "string") {
    throw new ArtifactToolError("invalid_color", "ColorConfig requires a string or rgb/theme color object");
  }
  const value = color.value.replace(/^#/, "");
  if (color.type === "rgb" && !/^[\da-f]{6}$/i.test(value)) throw new ArtifactToolError("invalid_color", "rgb ColorConfig value must contain six hexadecimal digits");
  if (color.type === "theme" && ![...Object.keys(defaultThemeColors), "hlink", "folHlink"].includes(value)) throw new ArtifactToolError("invalid_color", `unsupported theme color: ${value}`);
  const transform = color.transform;
  if (transform !== undefined && (!transform || typeof transform !== "object" || Array.isArray(transform) || Object.entries(transform).some(([key, amount]) => !["opacity", "lighten", "darken"].includes(key) || !Number.isFinite(amount) || amount < 0 || amount > 100))) {
    throw new ArtifactToolError("invalid_color", "color transforms must be opacity, lighten, or darken values from 0 to 100");
  }
  return { type: color.type, value, ...(transform ? { transform: { ...transform } } : {}) };
}
