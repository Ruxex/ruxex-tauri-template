import type { Story } from "@ruxex/component-catalog";
import { LanguageCard } from "./LanguageCard";

export default { title: "C Pattern / Settings / Language Card" };

export const Japanese: Story = () => (
  <div className="max-w-3xl p-4">
    <LanguageCard language="ja" onLanguageChange={() => undefined} />
  </div>
);
