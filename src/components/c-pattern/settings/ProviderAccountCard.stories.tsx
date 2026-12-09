import type { Story } from "@ruxex/component-catalog";
import { ProviderAccountCard } from "./ProviderAccountCard";

export default { title: "C Pattern / Settings / Provider Account Card" };

export const Authenticated: Story = () => (
  <div className="max-w-3xl p-4">
    <ProviderAccountCard
      provider="Example Provider"
      authStatus="authenticated"
      account="catalog@example.com"
      dataDirectory="~/.ruxex"
    />
  </div>
);
