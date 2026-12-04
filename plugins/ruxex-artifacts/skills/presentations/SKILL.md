---
name: office-presentations
description: Use when creating, importing, editing, reviewing, or validating local PowerPoint PPTX files, including templates, charts, and slide rendering.
---

# Office Files: Presentations

Use `office-files` and `@ruxex/artifact-tool` for local PPTX work. Resolve the
sibling executable from this `SKILL.md`'s absolute path and invoke it by full
path. Read [runtime rules](../RUNTIME.md) before using packaged paths.

## Choose a workflow

- Read-only request: inspect and answer without changing the deck. Content
  review: report findings; edit only when asked.
- New deck: create the requested slide count. Add a cover only when requested
  or useful.
- Existing deck: inspect it first. Import support is partial; unsupported
  content may be reported or lost. Treat imported decks as content references
  when fidelity matters, and do not claim a faithful round-trip.

## Read before authoring

Before drafting or editing, read the [API reference map](references/api-reference-map.md)
and [API compatibility](references/api-compatibility.md), plus the guides that
match the task:

- New slide or visual edit: [design and review](references/design-guidance.md).
- Supplied deck: [template workflow](references/template-workflow.md).
- Any created or edited deck: [rendering review](references/rendering-review.md).
- Cover, charts/tables, rendering, copy, accessibility, or finance: read its
  specific guide under `references/` or `domain-guidance/`.

Follow the user's brief, branding, and reference deck. A source deck supplied
only for its text or data is not automatically a design template.

## Content and design

- Ground claims in supplied material or verified sources. Preserve units,
  dates, assumptions, and caveats; cite sources on-slide or in speaker notes.
- Give each slide one purpose and a clear title. Remove vague claims, filler,
  and unsupported promotional language.
- Respect the requested design, branding, and retained templates. Keep content
  readable and within bounds. The API uses CSS pixels at 96 DPI.
- Keep shapes, tables, and charts editable. Check chart categories, series,
  dates, totals, and displayed precision against the source.

## Local workflow

1. Check operations with
   `"/absolute/path/to/skill/office-files" capabilities --json`.
2. Inspect existing decks with
   `"/absolute/path/to/skill/office-files" pptx read --input /absolute/path/source.pptx --json`;
   follow the matching guides before editing.
3. Build with one `.mjs` file and documented `Presentation` APIs. Run it using
   `"/absolute/path/to/skill/office-files" run /absolute/path/build.mjs`.
4. Export to an absolute path and run `pptx validate`. Validation checks package
   structure, not content or visual quality.
5. For every created or edited deck, run `pptx helper render-slides` on the
   exported PPTX after the final change. Open and inspect every slide image;
   contact sheets are only for deck-level flow. Repeat rendering after any fix.
6. If rendering fails, report that visual review could not be completed;
   validation and source-model previews are not substitutes.
7. Report the output path and material limitations.

Local renders can differ from PowerPoint and omit imported objects. Contact
sheets show deck flow; inspect every exported slide at full size.

```js
import { Presentation, PresentationFile } from "@ruxex/artifact-tool";

const deck = Presentation.create({
  title: "Project Review",
  slideSize: { width: 1280, height: 720 },
});
const slide = deck.slides.add();
slide.addNotes("Source: supplied project report.");
const file = PresentationFile.exportPptx(deck);
const result = await file.save("/absolute/path/review.pptx");
console.log(JSON.stringify(result));
```
