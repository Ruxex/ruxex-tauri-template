# Login Required outline panel

## Intent

Present the unauthenticated new-chat state as helpful information rather than a warning, with a concise sign-in invitation.

## Scope

- Update only the Login Required panel in `NewChatComposer`.
- Use an info semantic and icon; label the destination as account settings and align its action to the panel's trailing edge.
- Do not change the separate sign-in hint shown in an existing conversation's composer.

## Approaches

- **Base-color outlined info alert (selected):** use the existing alert component's info treatment, set the border to `base-300`, and use an information icon. This presents sign-in as a next step without implying an error.
- **Warning-colored outline:** use warning colors and an alert icon. This would overstate the severity of a normal sign-in requirement.

## Implementation calls

- Increase panel padding, reduce the title size, and use an information icon.
- Place the icon at the panel's top-left and increase the vertical gap between the sign-in heading and account settings link.
- Keep the icon and heading on one row, and match the chat composer width using `w-full max-w-3xl`.
- Point the action to `/settings/account`, label it with the localized account settings name, and right-align it within the content column.
- Remove the drop shadow if it competes with the new outline.
- Use the theme's `base-300` color for the panel border and `info` colors for its text and action.
- Verify the focused UI checks and inspect the final diff; do not change authentication behavior.
