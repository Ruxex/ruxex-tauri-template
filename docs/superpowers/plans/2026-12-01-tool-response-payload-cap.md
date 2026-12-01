# Tool Response Payload Cap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Keep full tool outputs out of React by projecting each output to at most 300 Unicode characters at the Tauri boundary.

**Architecture:** Add a Rust projection layer that extracts a bounded `toolOutputPreview`, then removes the full output value from all React-bound payloads. Apply it to nested ThreadItems in invoke responses. For live output, send ordinary deltas up to 300 characters for React to append into bounded state, and send head/tail replacement snapshots only for oversized deltas or replacement events.

**Tech Stack:** Rust, serde_json, Tauri events, TypeScript, React external event store.

**Spec:** `docs/superpowers/specs/2026-12-01-tool-response-payload-cap-design.md`

## Global Constraints

- Keep App Server protocol and saved source data unchanged.
- Preserve ordinary user/assistant messages, tool arguments, and command strings.
- Cap tool output at 300 Unicode characters: first 150, one ellipsis, last 149.
- Apply the cap before Tauri sends data to React, for both events and invoke responses; the React-bound projection must omit full output values.
- Do not add or run tests unless the user asks to test or verify implementation.

## Review Focus

- A single huge streamed delta must not enter an emitted event or retained accumulator; emit a snapshot containing only first 150 and rolling last 149 Unicode scalar values.
- Many small deltas must not grow React state; emit replaceable bounded snapshots.
- A completed item or fetched history page must have the same projection as its live preview.
- Nested ThreadItems in turns, timeline entries, thread reads, resumes, and forks must be found without truncating message text or tool arguments.
- Tool-shaped JSON under arguments and ordinary message content must not be treated as a ThreadItem; `turn/diff/updated` and `webSearch.results` must not bypass the cap.
- State keyed by thread/turn/item must be cleared on item completion or connection teardown and must not leak across reused IDs.
- Output updates received during resynchronization must restore the active turn and running status.

---

## File Structure

- Create `src-tauri/src/app_server/tool_output.rs` for output text projection, bounded stream accumulation, and recursive JSON handling of known ThreadItem output fields.
- Modify `src-tauri/src/app_server.rs` to register the module and project invoke responses before returning them to the WebView.
- Modify `src-tauri/src/app_server/connection.rs` to project output-bearing notifications and emit bounded UI snapshots for deltas.
- Modify `src/app-server/events.ts` to define the Tauri-only output snapshot event.
- Modify `src/app-server/event-reducer.ts`, `src/app-server/event-notification-reducer.ts`, and `src/app-server/tool-output-preview.ts` to append bounded deltas or replace bounded state without retaining full output.
- Modify `src/components/feature/conversation/conversation-item-normalizer.ts` to render `toolOutputPreview` instead of serializing full results.
- Modify Markdown rendering for tool activity only if a secondary cap is needed; do not cap ordinary chat messages.

## Task 1: Rust bounded output projection

**Files:**
- Create: `src-tauri/src/app_server/tool_output.rs`
- Modify: `src-tauri/src/app_server.rs`

**Interfaces:**
- Produce a pure helper that returns unchanged strings up to 300 Unicode scalar values and otherwise returns first 150 + `…` + last 149.
- Produce a bounded stream accumulator that stores at most 300 visible characters plus a count/flag, retaining the first 150 and rolling last 149.
- Produce a protocol-container-only projection that attaches a compact `toolOutputPreview` and removes full output fields from known ThreadItems: command aggregated output, MCP result, dynamic tool text, Function Call output, file-change diffs, web search results, and image generation result. Preserve arguments, command text, image references, status, and identity fields.

- [ ] Implement the bounded string projection and accumulator.
- [ ] Implement ThreadItem projection through known protocol container keys only, preserving tool arguments, user/assistant content, and unrelated fields.
- [ ] Register the module and inspect Rust types/conversions needed to apply projection to `ClientResponse` without changing the invoke payload contract.

## Task 2: Apply projection to invoke responses and live Tauri events

**Files:**
- Modify: `src-tauri/src/app_server.rs: app_server_request and DesktopAppServerEvent`
- Modify: `src-tauri/src/app_server/connection.rs: install_connection`
- Modify: `src-tauri/src/app_server/tool_output.rs`

**Interfaces:**
- Add desktop event variants for bounded output deltas (`delta` max 300 Unicode chars) and replacement snapshots (`head`, `tail`, and truncation state).
- Track live output by `(threadId, turnId, itemId, output field)` in the connection task.
- Use the same UI-only preview field on completed/history item projections; do not add it to generated protocol declarations.

- [ ] Project nested ThreadItems in all invoke responses before they are serialized to the WebView, including item/turn/timeline/read/resume/fork response shapes.
- [ ] Emit ordinary deltas up to 300 Unicode chars, oversized-delta snapshots, and replacement snapshots for file change patch updates; never emit a larger delta to React.
- [ ] Clip `turn/diff/updated.params.diff` before emitting it.
- [ ] Sanitize item/turn notifications that carry completed output, and clear per-item stream state at completion and connection teardown.
- [ ] Preserve full request/response logging and upstream App Server values as specified.

## Task 3: Store only bounded live previews in React

**Files:**
- Modify: `src/app-server/events.ts`
- Modify: `src/app-server/event-reducer.ts`
- Modify: `src/app-server/event-notification-reducer.ts`
- Create: `src/app-server/tool-output-preview.ts`
- Modify: `src/components/feature/conversation/conversation-item-normalizer.ts`

**Interfaces:**
- Add `toolOutputDelta` and `toolOutputSnapshot` AppServerEvent variants matching Tauri payloads.
- Store bounded head/tail state on each live item; append deltas up to 300 chars and replace that state on snapshots.
- Extend the local frontend item view type with optional `toolOutputPreview` and render it before protocol result fields.

- [ ] Add the new event type and reducer path.
- [ ] Ensure event history stores only bounded delta/snapshot events and not raw output-bearing notifications.
- [ ] Ensure completion notifications replace the preview with the bounded final item and preserve existing status handling.
- [ ] Ensure history items render `toolOutputPreview` after Tauri has removed original output fields.

## Task 4: Review final data paths

**Files:**
- Review changed Rust and frontend files listed above.

- [ ] Trace each output-bearing notification from App Server receive through Tauri emit and React state.
- [ ] Trace `thread/items/list`, `thread/turns/list`, `thread/timeline/list`, and nested `thread/read`, `thread/resume`, and `thread/fork` responses through Query cache.
- [ ] Confirm web search and image generation results use the bounded preview, and tool arguments remain untouched.
- [ ] Confirm ordinary messages, tool inputs, command text, item statuses, and response envelope shapes are unchanged.
- [ ] Run `git diff --check` and inspect the final diff. Do not add or run tests unless the user requests them.
