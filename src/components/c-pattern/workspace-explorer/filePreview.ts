export type FilePreviewKind = { kind: "image"; mimeType: string } | { kind: "text" };

export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;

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

export function bytesFromBase64(dataBase64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
