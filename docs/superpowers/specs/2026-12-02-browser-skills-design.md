# Browser Skills: Browser Control and WebBrowsing

## Intent

Remove the Tauri Browser/Computer Use capability card and the Chrome extension integration. Make two bundled Skills the browser entry points with clear, non-overlapping defaults.

## Goals

- Remove the Browser/Computer Use card from App Server settings.
- Remove the Chrome extension, its Tauri Native Messaging bridge, and its BrowserUse dynamic tool registration.
- Remove any old Native Messaging host registration when an upgraded app starts.
- Rename the AgentBrowser Skill to Browser Control.
- Keep the Moli Skill as WebBrowsing and document that Moli supports ordinary page interactions, including clicks and text entry.
- Use Browser Control when the user's existing Chrome tabs or login session are required; use WebBrowsing for ordinary research, extraction, and interaction.
- Stop installing Chrome for Testing during `make install` or browser-tool staging.
- Remove the old `agent-browser` vendored Skill directory during default Skill sync without affecting user Skills.

## Non-goals

- Remove App Server protocol types that describe Browser/Computer Use; they remain part of the upstream protocol contract.
- Automatically remove a user's locally installed Chrome extension. The app only removes its own Native Messaging registration.
- Change the pinned AgentBrowser or Moli CLI distributions.

## Approaches

- Fully remove the extension-backed Tauri path and use the two explicitly routed Skills. This matches the requested setup and avoids a dead bridge after deleting the extension.
- Remove only the settings card and extension assets while retaining the Tauri bridge. Rejected because its BrowserUse tools would have no provider.
- Keep the extension as a fallback. Rejected because the request is to remove it.

## Design

The Tauri App Server settings page no longer renders the Browser/Computer Use card. The extension files, Rust Native Messaging host and bridge, frontend BrowserUse dynamic tool schema and dispatch, and extension-specific check command are removed. A small cleanup routine removes the previously registered `com.ruxex.browser` Native Messaging host at app startup and remains callable by the old unregister command. It does not remove extensions from Chrome.

The bundled `browser-control` Skill uses AgentBrowser for existing Chrome tabs and sessions; it requires an open browser and may need first-connection approval. It does not install Chrome automatically. The `web-browsing` Skill uses Moli for normal web research, extraction, and interactions that do not require the user's Chrome profile. Package staging continues to pin and verify both binaries and copies the renamed Skill folder.

## Compatibility

The generated App Server protocol types are retained because they represent upstream wire fields, not the deleted desktop extension implementation. Existing app-managed `agent-browser` Skill copies are removed when the new `browser-control` Skill is synced; user-managed Skills are outside that path and remain untouched.
