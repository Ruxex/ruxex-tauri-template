import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { findMissingStories } from "./check-catalog-component-stories.mjs";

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
  expect(findMissingStories(root)).toEqual(["feature/settings/Widget.tsx"]);
  writeFileSync(join(dir, "Widget.stories.tsx"), "export const Default = () => null;\n");
  expect(findMissingStories(root)).toEqual([]);
});
