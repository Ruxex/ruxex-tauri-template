import { createCodePlugin } from "@streamdown/code";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { getUiThemeMode, useUiPreferences } from "@/app/ui-preferences";
import { filePreviewLanguageForName } from "./filePreview";

const SHIKI_THEME_BY_PRESET = {
  "vscode-dark": "dark-plus",
  "github-light": "github-light",
  "github-dark": "github-dark",
  dracula: "dracula",
  nord: "nord",
  "solarized-light": "solarized-light",
  monokai: "monokai",
  "tokyo-night": "tokyo-night",
  "catppuccin-mocha": "catppuccin-mocha",
  "gruvbox-dark": "gruvbox-dark-medium",
  "one-dark": "one-dark-pro",
} as const;

function shikiThemeForPreset(preset: string | undefined, mode: "light" | "dark") {
  if (preset && preset in SHIKI_THEME_BY_PRESET) {
    return SHIKI_THEME_BY_PRESET[preset as keyof typeof SHIKI_THEME_BY_PRESET];
  }
  return mode === "dark" ? "dark-plus" : "light-plus";
}

export function FilePreviewCode({ contents, fileName }: { contents: string; fileName: string }) {
  const { preferences } = useUiPreferences();
  const mode = getUiThemeMode(preferences.theme);
  const theme = shikiThemeForPreset(preferences.theme.preset, mode);
  const language = filePreviewLanguageForName(fileName);
  const highlighter = useMemo(() => createCodePlugin({ themes: [theme, theme] }), [theme]);
  type HighlightedCode = NonNullable<ReturnType<typeof highlighter.highlight>>;
  const [highlighted, setHighlighted] = useState<HighlightedCode | null>(null);

  useEffect(() => {
    setHighlighted(null);
    if (!language) return;

    let active = true;
    const resolvedLanguage = language as Parameters<typeof highlighter.highlight>[0]["language"];
    if (!highlighter.supportsLanguage(resolvedLanguage)) return;
    const themes: Parameters<typeof highlighter.highlight>[0]["themes"] = [theme, theme];
    const result = highlighter.highlight({ code: contents, language: resolvedLanguage, themes }, (next) => {
      if (active) setHighlighted(next);
    });
    if (result) setHighlighted(result);

    return () => {
      active = false;
    };
  }, [contents, highlighter, language, theme]);

  return (
    <section
      aria-label={fileName}
      className="m-0 min-h-full min-w-full rounded bg-base-200/50 p-3 font-mono text-xs leading-5 text-base-content"
    >
      <pre className="m-0">
        <code>
          {highlighted
            ? highlighted.tokens.map((line, lineIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: Highlight rows are stateless and follow source order.
                <span key={lineIndex}>
                  {line.map((token, tokenIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: Highlight tokens are stateless and follow source order.
                    <span key={tokenIndex} style={token.htmlStyle as CSSProperties}>
                      {token.content}
                    </span>
                  ))}
                  {lineIndex < highlighted.tokens.length - 1 ? "\n" : null}
                </span>
              ))
            : contents}
        </code>
      </pre>
    </section>
  );
}
