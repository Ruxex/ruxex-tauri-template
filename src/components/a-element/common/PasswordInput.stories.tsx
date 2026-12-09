import type { Story } from "@ruxex/component-catalog";

import { PasswordInput } from "./PasswordInput";

type Args = { disabled: boolean };

export default {
  title: "A Element / Common / Password Input",
  controls: { disabled: { type: "boolean", default: false } },
};

export const Default: Story<Args> = ({ disabled }) => (
  <div className="max-w-md p-4">
    <PasswordInput id="catalog-password" label="Access token" value="example-secret" disabled={disabled} readOnly />
  </div>
);

export const Empty: Story<Args> = ({ disabled }) => (
  <div className="max-w-md p-4">
    <PasswordInput id="catalog-password-empty" label="Access token" placeholder="Enter token" disabled={disabled} />
  </div>
);
