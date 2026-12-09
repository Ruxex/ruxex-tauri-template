# Chat file attachments design

## Intent

Allow users to attach ordinary files to chat messages while keeping image
attachments as multimodal image inputs. Make non-image files available to the
Agent from the thread's working directory without adding a generic file variant
to the App Server protocol.

## Current behavior

- The new-chat and existing-chat composers share an image-only file input.
- Images are encoded as data URLs and sent as `UserInput::image`.
- `UserInput` has no generic file input type.
- The thread's working directory is supplied by the App Server and is available
  to the conversation view. New chats choose or create their working directory
  before starting the thread.
- `DesktopConfigBuilder` is the existing API for host applications to configure
  product-specific runtime behavior.

## Goals and constraints

- Continue sending image files as image inputs; do not copy them to disk merely
  to make them available to the Agent.
- Allow other file types to be selected and retained with the draft.
- Accept files dropped anywhere on the chat composer and route them through the
  same validation, preview, storage, and prompt-reference flow as files picked
  through the file chooser.
- Copy each non-image attachment into
  `<thread cwd>/<configured workspace directory>/attachments/` before sending.
- Let the native file picker and Tauri webview file-drop event provide source
  paths; keep file bytes out of frontend IPC payloads.
- Prefix the user text with one `Attached File: <relative path>` line for each
  non-image attachment. If the user supplied no text, send the path line as the
  text input so the Agent still receives the reference.
- Derive paths from the App Server's thread `cwd`; never fall back to the
  desktop process CWD when a thread CWD is missing.
- Use a collision-resistant generated filename plus a sanitized original
  filename, and create files without replacing an existing path.
- Keep attachments ignored by Git through a `.gitignore` owned by the configured
  workspace directory. Preserve any existing user content in that file and add
  the managed attachments rule only once.
- Keep the file transfer behind a Tauri native boundary. The App Server receives
  only the relative path in the ordinary text input; raw non-image file bytes
  are not serialized into its protocol payload.
- Reject invalid workspace directory names (absolute paths, separators, `.` or
  `..`) and ensure resolved output paths stay inside the thread CWD.
- Show the selected file name and allow removing it before submission, matching
  the existing attachment interaction.
- While files are dragged over the composer, show a clear drop target; ignore
  drops that contain no files and prevent the browser from opening dropped files.
- Accept a Tauri drop only when its pointer position is inside the composer, even
  though Tauri reports file drops at the webview level.

## Approaches

- **Copy non-image files into an app-owned workspace subdirectory and reference
  them in the prompt. Recommended.** It uses existing Agent file tools and the
  current text-input protocol while leaving images on their existing multimodal
  route.
- Add a generic file payload to the App Server protocol. This would require
  changes outside the Tauri UI and a defined storage or upload mechanism; the
  current protocol has no such type.
- Put files directly in the thread CWD. This makes them easy to find but creates
  clutter and increases collisions with user files.

## Implementation decisions

- Add a `workspace_metadata_dir_name` setting to `DesktopConfig` and its builder,
  defaulting to `.ruxex`, so consuming applications can choose the directory
  name at startup.
- Expose the effective directory name to the frontend through a Tauri command;
  the native file-copy operation also uses the same configured value.
- Use `<workspace_metadata_dir_name>/attachments/` as the target directory.
- Use the installed Tauri dialog plugin for file selection and
  `getCurrentWebview().onDragDropEvent` for OS file drops. Convert Tauri's
  physical drop coordinates to webview CSS coordinates before checking the
  composer bounds.
- Generate unique names and use exclusive creation so an existing file is never
  overwritten, even if generated names collide.
- Store a managed `/attachments/` ignore rule in
  `<workspace_metadata_dir_name>/.gitignore`; do not modify the repository-root
  `.gitignore`.
- Apply the same attachment behavior to existing-thread and new-chat composers.
- Preserve selected files if sending fails, and clear them after a successful
  submission or explicit removal.

## Non-goals

- Adding generic file support to the App Server protocol.
- Changing how images are encoded or delivered.
- Automatically extracting file contents in the UI.
- Changing thread working-directory selection or existing workspace files.
- Adding attachment retention or cleanup policies.

## Verification

- Unit-test configurable directory-name validation and path containment.
- Test collision handling, byte-for-byte file copying, and managed `.gitignore`
  updates without overwriting existing content.
- Test both composer flows: image inputs stay images, non-image files produce
  relative `Attached File:` prompt lines, and failed submissions retain drafts.
- Test drag-enter, drag-leave, drop, and non-file drops for both composer flows.
- Run the full TypeScript checks and Rust test suite.
