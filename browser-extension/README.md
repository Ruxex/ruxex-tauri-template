# Ruxex Browser extension

The extension connects one tab to the running Ruxex Desktop app through Chrome Native Messaging. It provides the `ruxex_browser` tools to **new threads** created while the extension is installed.

## Install for local development

1. Start Ruxex Desktop once. On startup it registers `com.ruxex.browser` for the current user and starts the authenticated local bridge.
2. In Chrome, open `chrome://extensions`, enable Developer mode, then choose **Load unpacked** and select this `browser-extension` directory.
3. Open the Ruxex Browser toolbar panel on the page you want the agent to use, then choose **Use this tab**.
4. To navigate between different site origins, choose **Allow all sites** and accept Chrome's optional permission prompt. The extension asks for this broad HTTP(S) access only after that action. You can revoke it from the same panel.
5. Start a new Ruxex thread and ask it to inspect or operate the connected tab.

The extension has active-tab access by default. It does not request required access to all websites during installation. Chrome's restricted pages, extension pages, and browser settings are not controllable.

## Operations and data

The tools read visible page text, visible controls, labels, and the connected page's origin and path. Page query strings, fragments, and input values are omitted from returned snapshots. Password and file inputs cannot be filled. The supported actions are navigation, click, text fill, a small key set, bounded scrolling, and screenshots of the connected tab while it is active.

Clicks and key presses can submit forms or cause a site to change data. Keep the connected tab under supervision. File upload and arbitrary JavaScript execution are not provided.

## Native Host lifecycle

The first desktop launch creates Chrome's per-user Native Messaging manifest, with the current desktop executable as its host path and this extension's fixed ID as its only allowed origin. If the app is moved or reinstalled at a new path, launching it again refreshes the manifest. The Native Host requires the desktop app to be running.

Before removing Ruxex Desktop, the installed executable can remove the user-level registration with:

```sh
ruxex-desktop --unregister-browser-native-host
```

The extension is not bundled into the desktop installer or published to the Chrome Web Store by this repository.

## Browser verification

The development flow above is intentionally manual. This repository check validates the manifest, pinned extension ID, host allowlist, and JavaScript syntax without launching a browser:

```sh
pnpm check:browser-extension
```

\n