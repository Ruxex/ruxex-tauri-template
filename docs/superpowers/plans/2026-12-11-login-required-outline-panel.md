# Login Required outline panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render the unauthenticated new-chat prompt as a spacious, outlined info alert with a concise sign-in invitation.

**Architecture:** Keep the existing `NewChatComposer` flow and use DaisyUI's outlined info treatment, with the theme's base border and a localized account settings link.

**Tech Stack:** React, Tailwind CSS, DaisyUI 5.

**Spec:** `docs/superpowers/specs/2026-12-11-login-required-outline-panel-design.md`

## Global Constraints

- Update only the Login Required panel in `NewChatComposer`.
- Present the unauthenticated state as informational with an information icon and a concise sign-in invitation.
- Label the destination as account settings and align its action to the panel's trailing edge.
- Do not change the separate sign-in hint shown in an existing conversation's composer.
- Increase panel padding to `px-8 py-7`; use an information icon and `text-xl sm:text-2xl` heading.
- Place the icon at the top-left with DaisyUI's vertical alert layout and `place-items-start`; use `mt-6` between the heading and action.
- Keep icon and heading on one row; set the panel to `mx-auto w-full max-w-3xl` with `grid-cols-1` so its contents stretch to the same width as the chat composer.
- Remove the drop shadow if it competes with the new outline.
- Use `alert-info alert-outline border-base-300`, and an info-colored action.
- Use the localized `accountSettings` string for the account link and align it to the content column's trailing edge.
- Add `accountSettings` to all 16 `chats.json` locale catalogs.
- Do not change authentication behavior.

## Review Focus

- Light and dark theme info colors — use semantic DaisyUI `info` tokens rather than fixed colors.
- Long localized heading or action label — preserve `min-w-0` and the existing responsive width limit so translated text can wrap.

---

### Task 1: Outline the new-chat login panel

**Files:**
- Modify: `src/components/c-pattern/chat/NewChatComposer.tsx` (Login Required alert)
- Modify: `src/locales/*/chats.json` (localized account settings link label)

- [ ] Add a translated `accountSettings` string to all 16 chat locale catalogs.
- [ ] Change the alert to DaisyUI's outlined info style, add `border-base-300`, increase padding to `px-8 py-7`, and place the information icon at the top-left using vertical alert layout and `place-items-start`.
- [ ] Keep the icon and heading on one row; set the panel to `mx-auto w-full max-w-3xl`.
- [ ] Reduce the heading to `text-xl sm:text-2xl`.
- [ ] Use `mt-6` between the heading and link; retain the localized account settings label and trailing-edge alignment.
- [ ] Run `git diff --check` and inspect the diff to confirm the change is limited to the alert styling.
