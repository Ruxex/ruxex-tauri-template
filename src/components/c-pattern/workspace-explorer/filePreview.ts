export type FilePreviewKind = { kind: "image"; mimeType: string } | { kind: "text" };

export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;

const PREVIEW_LANGUAGE_BY_EXTENSION: Record<string, string> = {
  c: "c",
  cc: "cpp",
  cfg: "ini",
  conf: "ini",
  cpp: "cpp",
  cs: "csharp",
  css: "css",
  csv: "csv",
  cxx: "cpp",
  env: "dotenv",
  go: "go",
  graphql: "graphql",
  gql: "graphql",
  h: "c",
  hpp: "cpp",
  html: "html",
  ini: "ini",
  java: "java",
  js: "javascript",
  jsx: "jsx",
  json: "json",
  kt: "kotlin",
  kts: "kotlin",
  lua: "lua",
  md: "markdown",
  markdown: "markdown",
  mjs: "javascript",
  mts: "typescript",
  php: "php",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sass: "sass",
  scss: "scss",
  sh: "shellscript",
  sql: "sql",
  svelte: "svelte",
  swift: "swift",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  vue: "vue",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "shellscript",
};

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  avif: "image/avif",
  bmp: "image/bmp",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
};

export function filePreviewKindForName(fileName: string): FilePreviewKind {
  const normalizedName = fileName.toLocaleLowerCase("en-US");
  const extension = normalizedName.split(".").at(-1);
  const imageMimeType = extension ? IMAGE_MIME_BY_EXTENSION[extension] : undefined;
  return imageMimeType ? { kind: "image", mimeType: imageMimeType } : { kind: "text" };
}

export function filePreviewLanguageForName(fileName: string): string | null {
  const normalizedName = fileName.toLocaleLowerCase("en-US");
  if (normalizedName === "dockerfile") return "dockerfile";
  if (normalizedName === "makefile") return "makefile";

  const extension = normalizedName.split(".").at(-1);
  return extension ? (PREVIEW_LANGUAGE_BY_EXTENSION[extension] ?? null) : null;
}

export function bytesFromBase64(dataBase64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function decodeTextPreview(bytes: Uint8Array): string | null {
  const isUtf16Le = bytes[0] === 0xff && bytes[1] === 0xfe;
  const isUtf16Be = bytes[0] === 0xfe && bytes[1] === 0xff;
  const encoding = isUtf16Le ? "utf-16le" : isUtf16Be ? "utf-16be" : "utf-8";
  const textBytes = isUtf16Le || isUtf16Be ? bytes.subarray(2) : bytes;

  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(textBytes);
    let controlCharacters = 0;
    for (const character of text) {
      const codePoint = character.codePointAt(0) ?? 0;
      if (
        codePoint === 0 ||
        (codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0c && codePoint !== 0x0d) ||
        codePoint === 0x7f
      ) {
        controlCharacters += 1;
      }
    }
    if (text.length > 0 && controlCharacters / text.length > 0.01) return null;
    return text;
  } catch {
    return null;
  }
}
