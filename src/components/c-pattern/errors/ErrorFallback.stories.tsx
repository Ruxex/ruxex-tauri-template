import type { Story } from "@ruxex/component-catalog";
import { ErrorFallback } from "./ErrorFallback";

export default { title: "C Pattern / Errors / Error Fallback" };

export const WithHomeAction: Story = () => <ErrorFallback onGoHome={() => undefined} />;
