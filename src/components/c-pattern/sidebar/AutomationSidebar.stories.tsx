import type { Story } from "@ruxex/component-catalog";
import type { ScheduleRecord } from "@/platform/schedules";
import { AutomationSidebarView } from "./AutomationSidebarView";

export default { title: "C Pattern / Sidebar / Automation Sidebar" };

const schedules: ScheduleRecord[] = [
  {
    id: "schedule-catalog",
    name: "Weekly review",
    prompt: "Review the project",
    icon: "calendar",
    color: "blue",
    threadId: "thread-catalog",
    permissionMode: "ask",
    cadence: { kind: "weekly", weekdays: [1], hour: 9, minute: 0, timeZone: "UTC" },
    enabled: true,
    nextRunAt: "2026-11-23T09:00:00Z",
    lastRun: { threadId: "thread-catalog", at: "2026-11-16T09:00:00Z", success: true, message: "Completed" },
  },
];

function Example({ state }: { state: "ready" | "empty" | "loading" | "error" }) {
  return (
    <div className="h-[32rem] w-80 border border-base-300 bg-base-100">
      <AutomationSidebarView
        onClose={() => undefined}
        schedules={state === "ready" ? schedules : []}
        isLoading={state === "loading"}
        isError={state === "error"}
        error={state === "error" ? "Unable to load" : null}
      />
    </div>
  );
}
export const RecentRuns: Story = () => <Example state="ready" />;
export const Empty: Story = () => <Example state="empty" />;
export const Loading: Story = () => <Example state="loading" />;
export const ErrorState: Story = () => <Example state="error" />;
