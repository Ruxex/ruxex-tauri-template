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

const TEXT_EXTENSIONS = new Set([
  "c",
  "cc",
  "cfg",
  "conf",
  "cpp",
  "cs",
  "css",
  "csv",
  "cxx",
  "env",
  "go",
  "graphql",
  "gql",
  "h",
  "hpp",
  "html",
  "ini",
  "java",
  "js",
  "json",
  "jsx",
  "kt",
  "kts",
  "lock",
  "log",
  "lua",
  "md",
  "markdown",
  "mjs",
  "mts",
  "php",
  "py",
  "rb",
  "rs",
  "sass",
  "scss",
  "sh",
  "sql",
  "svelte",
  "swift",
  "toml",
  "ts",
  "tsx",
  "txt",
  "vue",
  "xml",
  "yaml",
  "yml",
  "zsh",
]);

const TEXT_FILE_NAMES = new Set([
  ".dockerignore",
  ".editorconfig",
  ".env",
  ".gitignore",
  ".npmrc",
  ".prettierignore",
  ".prettierrc",
  "dockerfile",
  "makefile",
]);

export function filePreviewKindForName(fileName: string): FilePreviewKind | null {
  const normalizedName = fileName.toLocaleLowerCase("en-US");
  if (TEXT_FILE_NAMES.has(normalizedName)) return { kind: "text" };

  const extension = normalizedName.split(".").at(-1);
  if (!extension) return null;

  const imageMimeType = IMAGE_MIME_BY_EXTENSION[extension];
  if (imageMimeType) return { kind: "image", mimeType: imageMimeType };
  return TEXT_EXTENSIONS.has(extension) ? { kind: "text" } : null;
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
