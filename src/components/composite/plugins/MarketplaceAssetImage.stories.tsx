import type { Story } from "@ruxex/component-catalog";

import { MarketplaceAssetImage } from "./MarketplaceAssetImage";

export default { title: "Composite / Plugins / Marketplace Asset Image" };

export const Unavailable: Story = () => (
  <div className="size-16 rounded-box border border-base-300 bg-base-200">
    <MarketplaceAssetImage alt="Example plugin" />
  </div>
);
