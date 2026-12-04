---
name: office-documents
description: Use when creating, reading, reviewing, validating, previewing, or editing local Word DOCX files, including templates, comments, tracked changes, fields, and accessibility checks.
---

# Office Files: Documents

Use the bundled `office-files` command and `@ruxex/artifact-tool` for local
DOCX work. Resolve the sibling executable from the absolute path to this
`SKILL.md` supplied by the active Skill context, and invoke it by full path.
The JavaScript API creates supported DOCX files. The Rust CLI handles reading,
validation, audits, and focused package edits. Page images use the embedded
BetterOffice renderer. The desktop's SVG preview shows document content, not
Word pagination or exact layout.

## Choose a workflow

| Task | Read |
| --- | --- |
| Read, review, compare, or inspect a DOCX | [Read and review](tasks/read-review.md), [Compare](tasks/compare-versions.md), [Feature audit](tasks/feature-audit.md) |
| Create or edit content | [Create and edit](tasks/create-edit.md) |
| Keep or derive a template | [Template styles](tasks/template-styles.md), [Template fidelity](tasks/template-fidelity.md) |
| Render pages | [Render and verify](tasks/render-verify.md) |
| Work with comments, revisions, fields, forms, or equations | Read the matching guide in `tasks/` before acting |
| Redact, scrub properties, or review accessibility | [Text redaction](tasks/redaction.md), [Privacy](tasks/privacy.md), [Accessibility audit](tasks/accessibility-audit.md) |
| Export tables or repair table geometry | [Tables and CSV](tasks/tables-interchange.md) |

Read the guide for the requested operation before acting. Also read template
guidance when the supplied file's structure or formatting must be retained,
render guidance before visual-fidelity claims, and the matching specialist
guide for comments, fields, forms, privacy, or accessibility work.

## Rules

- Write for the named reader and purpose. Preserve the source's meaning,
  uncertainty, units, dates, and qualifications.
- Follow user formatting and supplied templates. Use Word's `Title` style or a
  clear equivalent only when no existing title style takes precedence.
- Inspect import diagnostics before editing. Do not export a lossy import
  unless the user accepts the reported loss.
- Validate generated or transformed files with `docx validate`. This checks
  package structure; it does not prove visual fidelity or full Word behavior.
- When layout matters, render and review every page after the final change.
  Rendering uses BetterOffice; if it fails, report the error instead of
  switching to a host renderer.

## Quick workflow

1. Check operations with `"/absolute/path/to/skill/office-files" capabilities --json`.
2. Read the matching task guide and inspect the source file and diagnostics.
3. Use `Document.create()` for a new file or `Document.load(path)` for a
   supported shallow import. Use a focused CLI helper for supported package
   edits documented in the task guide.
4. Run a builder with `"/absolute/path/to/skill/office-files" run /absolute/path/build.mjs`.
5. Validate the saved DOCX. Render pages when layout is part of the request.
6. Report the output path and material diagnostics or unsupported content.

```js
import { Document } from "@ruxex/artifact-tool";

const document = await Document.create({ title: "Project Report", pageSize: "a4" });
document.addHeading("Project Report", 1);
document.addParagraph("This report summarizes the project status.");
await document.exportDocx("/absolute/path/report.docx");
```
