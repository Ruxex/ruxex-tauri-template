import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import * as catalogCheck from "./check-catalog-component-stories.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("requires stories for components but not re-export barrels or a wrapper's view", () => {
  const root = mkdtempSync(join(tmpdir(), "component-catalog-check-"));
  roots.push(root);
  const dir = join(root, "feature", "settings");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "Barrel.tsx"), 'export { Widget } from "./Widget";\n');
  writeFileSync(join(dir, "Widget.tsx"), "export function Widget() { return null; }\n");
  writeFileSync(join(dir, "WidgetView.tsx"), "export function WidgetView() { return null; }\n");
  expect(catalogCheck.findMissingStories(root)).toEqual(["feature/settings/Widget.tsx"]);
  writeFileSync(join(dir, "Widget.stories.tsx"), "export const Default = () => null;\n");
  expect(catalogCheck.findMissingStories(root)).toEqual([]);
});

it("accepts only the four ordered granularity folders", () => {
  const root = mkdtempSync(join(tmpdir(), "component-granularity-check-"));
  roots.push(root);
  for (const path of [
    "a-element/common/Element.tsx",
    "b-control/common/Control.tsx",
    "c-pattern/chat/Pattern.tsx",
    "d-screen/chat/Screen.tsx",
    "a-element/common/forms/Nested.tsx",
    "base/common/Legacy.tsx",
    "z-widget/common/Unknown.tsx",
  ]) {
    const file = join(root, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "export function Component() { return null; }\n");
  }

  expect(catalogCheck.findInvalidGranularityPaths).toBeTypeOf("function");
  expect(catalogCheck.findInvalidGranularityPaths(root)).toEqual([
    "a-element/common/forms/Nested.tsx",
    "base/common/Legacy.tsx",
    "z-widget/common/Unknown.tsx",
  ]);
});

it("derives catalog categories from granularity and domain folders", () => {
  const root = mkdtempSync(join(tmpdir(), "component-story-title-check-"));
  roots.push(root);
  const component = join(root, "a-element", "common", "Widget.tsx");
  mkdirSync(join(component, ".."), { recursive: true });
  writeFileSync(component, "export function Widget() { return null; }\n");
  writeFileSync(
    component.replace(/\.tsx$/, ".stories.tsx"),
    'export default { title: "A Element / Common / Widget" };\n',
  );

  expect(catalogCheck.findUngroupedStories(root)).toEqual([]);
  writeFileSync(
    component.replace(/\.tsx$/, ".stories.tsx"),
    'export default { title: "Element / Common / Widget" };\n',
  );
  expect(catalogCheck.findUngroupedStories(root)).toEqual([
    {
      componentFile: "a-element/common/Widget.tsx",
      expectedTitle: "A Element / Common / Widget",
      title: "Element / Common / Widget",
    },
  ]);
});

it("rejects component imports from a lower layer to a higher layer", () => {
  const root = mkdtempSync(join(tmpdir(), "component-layer-dependency-check-"));
  roots.push(root);
  const screen = join(root, "d-screen", "chat", "Screen.tsx");
  const control = join(root, "b-control", "common", "Control.tsx");
  const element = join(root, "a-element", "common", "Element.tsx");
  const pattern = join(root, "c-pattern", "chat", "Pattern.tsx");
  for (const file of [screen, control, element, pattern]) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "export function Component() { return null; }\n");
  }
  writeFileSync(screen, 'import { Control } from "../../b-control/common/Control";\nexport { Control };\n');
  writeFileSync(element, 'import { Pattern } from "../../c-pattern/chat/Pattern";\nexport { Pattern };\n');

  expect(catalogCheck.findLayerDependencyViolations).toBeTypeOf("function");
  expect(catalogCheck.findLayerDependencyViolations(root)).toEqual([
    {
      importer: "a-element/common/Element.tsx",
      imported: "c-pattern/chat/Pattern.tsx",
    },
  ]);
});
