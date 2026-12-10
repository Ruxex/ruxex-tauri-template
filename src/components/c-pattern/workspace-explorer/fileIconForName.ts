import defaultFile from "@iconify-icons/vscode-icons/default-file";
import fileTypeC from "@iconify-icons/vscode-icons/file-type-c";
import fileTypeCpp from "@iconify-icons/vscode-icons/file-type-cpp";
import fileTypeCsharp from "@iconify-icons/vscode-icons/file-type-csharp";
import fileTypeCss from "@iconify-icons/vscode-icons/file-type-css";
import fileTypeDocker from "@iconify-icons/vscode-icons/file-type-docker";
import fileTypeGo from "@iconify-icons/vscode-icons/file-type-go";
import fileTypeGraphql from "@iconify-icons/vscode-icons/file-type-graphql";
import fileTypeHtml from "@iconify-icons/vscode-icons/file-type-html";
import fileTypeJava from "@iconify-icons/vscode-icons/file-type-java";
import fileTypeJsOfficial from "@iconify-icons/vscode-icons/file-type-js-official";
import fileTypeJson from "@iconify-icons/vscode-icons/file-type-json";
import fileTypeKotlin from "@iconify-icons/vscode-icons/file-type-kotlin";
import fileTypeMarkdown from "@iconify-icons/vscode-icons/file-type-markdown";
import fileTypeMakefile from "@iconify-icons/vscode-icons/file-type-makefile";
import fileTypeNpm from "@iconify-icons/vscode-icons/file-type-npm";
import fileTypePhp from "@iconify-icons/vscode-icons/file-type-php";
import fileTypePnpm from "@iconify-icons/vscode-icons/file-type-pnpm";
import fileTypePython from "@iconify-icons/vscode-icons/file-type-python";
import fileTypeRuby from "@iconify-icons/vscode-icons/file-type-ruby";
import fileTypeRust from "@iconify-icons/vscode-icons/file-type-rust";
import fileTypeSass from "@iconify-icons/vscode-icons/file-type-sass";
import fileTypeShell from "@iconify-icons/vscode-icons/file-type-shell";
import fileTypeSql from "@iconify-icons/vscode-icons/file-type-sql";
import fileTypeSvelte from "@iconify-icons/vscode-icons/file-type-svelte";
import fileTypeSwift from "@iconify-icons/vscode-icons/file-type-swift";
import fileTypeToml from "@iconify-icons/vscode-icons/file-type-toml";
import fileTypeTypescriptOfficial from "@iconify-icons/vscode-icons/file-type-typescript-official";
import fileTypeVue from "@iconify-icons/vscode-icons/file-type-vue";
import fileTypeXml from "@iconify-icons/vscode-icons/file-type-xml";
import fileTypeYaml from "@iconify-icons/vscode-icons/file-type-yaml";

type FileIcon = typeof defaultFile;

const iconByExtension: Record<string, FileIcon> = {
  c: fileTypeC,
  cc: fileTypeCpp,
  cpp: fileTypeCpp,
  cs: fileTypeCsharp,
  css: fileTypeCss,
  cxx: fileTypeCpp,
  go: fileTypeGo,
  gql: fileTypeGraphql,
  graphql: fileTypeGraphql,
  h: fileTypeC,
  hpp: fileTypeCpp,
  hxx: fileTypeCpp,
  html: fileTypeHtml,
  java: fileTypeJava,
  js: fileTypeJsOfficial,
  jsx: fileTypeJsOfficial,
  json: fileTypeJson,
  kt: fileTypeKotlin,
  kts: fileTypeKotlin,
  md: fileTypeMarkdown,
  markdown: fileTypeMarkdown,
  mjs: fileTypeJsOfficial,
  mts: fileTypeTypescriptOfficial,
  php: fileTypePhp,
  py: fileTypePython,
  rb: fileTypeRuby,
  rs: fileTypeRust,
  sass: fileTypeSass,
  scss: fileTypeSass,
  sh: fileTypeShell,
  sql: fileTypeSql,
  svelte: fileTypeSvelte,
  swift: fileTypeSwift,
  toml: fileTypeToml,
  ts: fileTypeTypescriptOfficial,
  tsx: fileTypeTypescriptOfficial,
  vue: fileTypeVue,
  xml: fileTypeXml,
  yaml: fileTypeYaml,
  yml: fileTypeYaml,
};

const iconByFileName: Record<string, FileIcon> = {
  "cargo.toml": fileTypeRust,
  dockerfile: fileTypeDocker,
  makefile: fileTypeMakefile,
  "package.json": fileTypeNpm,
  "pnpm-lock.yaml": fileTypePnpm,
  "yarn.lock": fileTypeNpm,
};

export function fileIconForName(fileName: string): FileIcon {
  const normalizedName = fileName.toLocaleLowerCase("en-US");
  const extension = normalizedName.split(".").at(-1);
  return iconByFileName[normalizedName] ?? (extension ? iconByExtension[extension] : undefined) ?? defaultFile;
}
