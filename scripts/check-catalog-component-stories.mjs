import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

const GRANULARITY_LAYERS = ["a-element", "b-control", "c-pattern", "d-screen"];
const GRANULARITY_ORDER = new Map(GRANULARITY_LAYERS.map((layer, index) => [layer, index]));

function collectComponentFiles(root, current = root) {
  const files = [];

  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectComponentFiles(root, path));
      continue;
    }

    if (
      entry.isFile() &&
      entry.name.endsWith(".tsx") &&
      !entry.name.endsWith(".test.tsx") &&
      !entry.name.endsWith(".stories.tsx")
    ) {
      const pairedView = entry.name.endsWith("View.tsx") && existsSync(path.replace(/View\.tsx$/, ".tsx"));
      const source = readFileSync(path, "utf8");
      const onlyReexports = !source.replace(/^\s*export\s+(?:type\s+)?\{[^}]*\}\s+from\s+["'][^"']+["'];?\s*$/gm, "").trim();
      if (pairedView || onlyReexports) continue;
      files.push(relative(root, path).split("\\").join("/"));
    }
  }

  return files.sort();
}

function collectSourceFiles(root, current = root) {
  const files = [];

  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(root, path));
    } else if (
      entry.isFile() &&
      /\.(?:ts|tsx)$/.test(entry.name) &&
      !/\.(?:test|stories)\.(?:ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      files.push(path);
    }
  }

  return files;
}

export function findInvalidGranularityPaths(root) {
  return collectComponentFiles(root).filter((componentFile) => {
    const segments = componentFile.split("/");
    return segments.length !== 3 || !GRANULARITY_ORDER.has(segments[0]);
  });
}

function resolveComponentImport(root, importer, specifier, sourceFiles) {
  let candidate;
  if (specifier.startsWith("@/components/")) {
    candidate = resolve(root, specifier.slice("@/components/".length));
  } else if (specifier.startsWith(".")) {
    candidate = resolve(dirname(importer), specifier);
  } else {
    return null;
  }

  const candidates = [candidate];
  if (!/\.[cm]?[jt]sx?$/.test(candidate)) {
    candidates.push(`${candidate}.ts`, `${candidate}.tsx`, `${candidate}/index.ts`, `${candidate}/index.tsx`);
  }
  return candidates.find((path) => sourceFiles.has(path)) ?? null;
}

export function findLayerDependencyViolations(root) {
  const sourceFiles = new Set(collectSourceFiles(root));
  const violations = [];

  for (const importer of sourceFiles) {
    const importerRelative = relative(root, importer).split("\\").join("/");
    const importerLayer = importerRelative.split("/")[0];
    const importerOrder = GRANULARITY_ORDER.get(importerLayer);
    if (importerOrder === undefined) continue;

    const source = readFileSync(importer, "utf8");
    const sourceFile = ts.createSourceFile(importer, source, ts.ScriptTarget.Latest, true);
    for (const statement of sourceFile.statements) {
      const specifier =
        ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
          ? statement.moduleSpecifier
          : undefined;
      if (!specifier || !ts.isStringLiteral(specifier)) continue;

      const imported = resolveComponentImport(root, importer, specifier.text, sourceFiles);
      if (!imported) continue;
      const importedRelative = relative(root, imported).split("\\").join("/");
      const importedLayer = importedRelative.split("/")[0];
      const importedOrder = GRANULARITY_ORDER.get(importedLayer);
      if (importedOrder !== undefined && importerOrder < importedOrder) {
        violations.push({ importer: importerRelative, imported: importedRelative });
      }
    }
  }

  return violations.sort((a, b) =>
    a.importer.localeCompare(b.importer) || a.imported.localeCompare(b.imported),
  );
}

export function findMissingStories(root) {
  const componentFiles = collectComponentFiles(root);

  return componentFiles.filter((componentFile) => {
    const storyFile = componentFile.replace(/\.tsx$/, ".stories.tsx");
    return !existsSync(join(root, storyFile));
  });
}

function humanizeSegment(segment) {
  const acronyms = new Map([
    ["api", "API"],
    ["mcp", "MCP"],
    ["oauth", "OAuth"],
    ["ui", "UI"],
  ]);

  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => acronyms.get(word.toLowerCase()) ?? capitalize(word))
    .join(" ");
}

function capitalize(word) {
  return `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`;
}

function expectedStoryTitle(componentFile) {
  const [granularity, category, filename] = componentFile.split("/");

  return [granularity, category, filename.replace(/\.tsx$/, "")]
    .map(humanizeSegment)
    .join(" / ");
}

export function findUngroupedStories(root) {
  return collectComponentFiles(root).flatMap((componentFile) => {
    const storyFile = componentFile.replace(/\.tsx$/, ".stories.tsx");
    if (!existsSync(join(root, storyFile))) return [];

    const source = readFileSync(join(root, storyFile), "utf8");
    const title = source.match(
      /export\s+default\s*\{\s*title\s*:\s*["']([^"']+)["']/,
    )?.[1];

    return title === expectedStoryTitle(componentFile)
      ? []
      : [{ componentFile, expectedTitle: expectedStoryTitle(componentFile), title }];
  });
}

function main() {
  const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const componentsRoot = join(repositoryRoot, "src", "components");
  const missing = findMissingStories(componentsRoot);

  if (missing.length > 0) {
    console.error("Missing colocated catalog stories:");
    for (const component of missing) {
      console.error(`- src/components/${component}`);
    }
    process.exitCode = 1;
    return;
  }

  const invalidPaths = findInvalidGranularityPaths(componentsRoot);
  if (invalidPaths.length > 0) {
    console.error(`Component folders must start with: ${GRANULARITY_LAYERS.join(", ")}`);
    for (const component of invalidPaths) {
      console.error(`- src/components/${component}`);
    }
    process.exitCode = 1;
    return;
  }

  const dependencyViolations = findLayerDependencyViolations(componentsRoot);
  if (dependencyViolations.length > 0) {
    console.error("component dependencies must flow from larger layers to smaller layers:");
    for (const { importer, imported } of dependencyViolations) {
      console.error(`- src/components/${importer} imports src/components/${imported}`);
    }
    process.exitCode = 1;
    return;
  }

  const ungrouped = findUngroupedStories(componentsRoot);
  if (ungrouped.length > 0) {
    console.error("catalog stories missing their granularity hierarchy:");
    for (const { componentFile, expectedTitle } of ungrouped) {
      console.error(`- src/components/${componentFile} (expected: ${expectedTitle})`);
    }
    process.exitCode = 1;
    return;
  }

  const count = collectComponentFiles(componentsRoot).length;
  console.log(
    `All ${count} component files have colocated catalog stories with grouped titles.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
