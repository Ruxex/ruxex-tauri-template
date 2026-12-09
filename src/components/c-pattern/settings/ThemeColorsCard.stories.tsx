import type { Story } from "@ruxex/component-catalog";
import { ThemeColorsCard } from "./ThemeColorsCard";

export default { title: "C Pattern / Settings / Theme Colors Card" };

export const PrimaryColor: Story = () => (
  <div className="max-w-3xl p-4">
    <ThemeColorsCard colors={{ primary: "oklch(57% 0.22 255)" }} onColorChange={() => undefined} />
  </div>
);
