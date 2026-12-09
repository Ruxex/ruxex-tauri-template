import type { Story } from "@ruxex/component-catalog";
import { InformationCircleIcon } from "@heroicons/react/24/outline";

import { DialogFooter, DialogHeader } from "./DialogParts";

export default { title: "B Control / Common / Dialog Parts" };

export const HeaderAndFooter: Story = () => (
  <section className="max-w-xl rounded-box bg-base-100 p-5 shadow-sm">
    <DialogHeader
      closeLabel="Close dialog"
      icon={InformationCircleIcon}
      onClose={() => undefined}
      title="Review settings"
      titleId="catalog-dialog-title"
    />
    <p className="text-sm text-base-content/70">
      Dialog content is kept intentionally small so the header and footer spacing remain visible.
    </p>
    <DialogFooter>
      <button aria-label="Cancel" className="btn btn-ghost btn-sm" type="button">
        Cancel
      </button>
      <button aria-label="Save changes" className="btn btn-primary btn-sm" type="button">
        Save changes
      </button>
    </DialogFooter>
  </section>
);
