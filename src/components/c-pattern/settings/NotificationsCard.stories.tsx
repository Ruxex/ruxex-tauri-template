import type { Story } from "@ruxex/component-catalog";
import { NotificationsCard } from "./NotificationsCard";

export default { title: "C Pattern / Settings / Notifications Card" };

export const Enabled: Story = () => (
  <div className="max-w-3xl p-4">
    <NotificationsCard
      enabled
      sound="universfield-notification"
      onSoundChange={() => undefined}
      onEnabledChange={() => undefined}
    />
  </div>
);
