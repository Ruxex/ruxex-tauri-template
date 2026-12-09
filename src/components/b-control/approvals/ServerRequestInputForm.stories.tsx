import type { Story } from "@ruxex/component-catalog";
import type { v2 } from "@/protocol";
import { ServerRequestInputForm } from "./ServerRequestInputForm";

export default { title: "B Control / Approvals / Server Request Input Form" };

const questions: v2.ToolRequestUserInputQuestion[] = [
  {
    id: "workspace",
    header: "Workspace",
    question: "Which workspace should I use?",
    isSecret: false,
    options: [
      { label: "Current workspace", description: "Use the currently open project." },
      { label: "Other workspace", description: "Choose a different location." },
    ],
    isOther: true,
  },
];

export const Open: Story = () => (
  <div className="max-w-lg rounded-box border border-base-300 bg-base-100 p-4">
    <ServerRequestInputForm disabled={false} onSubmit={() => undefined} questions={questions} />
  </div>
);

export const Disabled: Story = () => (
  <div className="max-w-lg rounded-box border border-base-300 bg-base-100 p-4">
    <ServerRequestInputForm disabled onSubmit={() => undefined} questions={questions} />
  </div>
);
