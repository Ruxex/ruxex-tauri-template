# Component boundaries

Classify components by the responsibility they own, not by line count, JSX
depth, or how visually large they appear. Keep the top-level granularity
folders in this order so the catalog reads from small to large:

| Folder | Use for | Boundary |
| --- | --- | --- |
| `a-element` | Standalone visual or semantic elements | One presentational role; props describe its state. It has no product workflow or app/runtime integration. |
| `b-control` | Self-contained interactions | Owns one focused interaction, including its local state, keyboard behavior, and accessible contract. |
| `c-pattern` | Domain sections and workflows | Composes elements and controls around one coherent product task or area. It may own local workflow state, but does not connect route-level or native runtime state. |
| `d-screen` | Route or window compositions | Connects application, App Server, or native runtime state and assembles patterns into a screen or window. |

The prefixes are intentional: alphabetical folder order must match increasing
responsibility. Put domain folders such as `common`, `conversation`, or
`settings` below the granularity folder.

## When to split a component

Extract a child when it has a distinct responsibility or interaction, a stable
contract, meaningful reuse, or value as an independently tested and catalogued
example. Keep implementation-only markup and one-off layout helpers private
to their parent. Do not split solely to reduce line count or JSX nesting.

Treat line count as a review signal, not a rule. A large `d-screen` may be a
clear orchestrator; a much smaller component may still combine unrelated
responsibilities. Before splitting, identify the child’s purpose, inputs, and
owned behavior. If those are not clear, keep it with its parent and clarify the
responsibility first.

## Composition and catalog

Dependencies flow from larger layers to smaller ones: `d-screen` may compose
`c-pattern`, `b-control`, and `a-element`; lower layers must not import higher
layers. Keep non-visual models and hooks next to the component or domain that
owns them rather than assigning a visual granularity to them.

Catalog stories should use the title shape
`<granularity> / <domain> / <component>`. The first two segments are the
catalog’s two category levels: granularity first, domain second. Keep stories
and focused tests beside their component.

## Existing folders

`base`, `composite`, and `feature` are the legacy grouping. Do not add new
components to those folders. When moving an existing component, choose its new
layer by the boundaries above and update its imports, tests, and catalog title
in the same change. Avoid move-only batches; migrate components while changing
their behavior or ownership.
