import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { SystemPromptCardView } from "./SystemPromptCardView";
import { DEFAULT_SYSTEM_PROMPT } from "./system-prompt-default";

export default { title: "C Pattern / Settings / System Prompt Card" };

function Example({
  idPrefix,
  initialStatus = null,
}: {
  idPrefix: string;
  initialStatus?: "saved" | "loadError" | "saveError" | null;
}) {
  const [prompt, setPrompt] = useState("Keep responses concise.");
  const [savedPrompt, setSavedPrompt] = useState("Keep responses concise.");
  const [status, setStatus] = useState<"saved" | "loadError" | "saveError" | null>(initialStatus);
  return (
    <SystemPromptCardView
      idPrefix={idPrefix}
      prompt={prompt}
      savedPrompt={savedPrompt}
      isLoading={false}
      isSaving={false}
      status={status}
      changePrompt={(value) => {
        setPrompt(value);
        setStatus(null);
      }}
      resetToDefault={() => {
        setPrompt(DEFAULT_SYSTEM_PROMPT);
        setStatus(null);
      }}
      save={async () => {
        setSavedPrompt(prompt);
        setStatus("saved");
      }}
    />
  );
}
export const Editable: Story = () => <Example idPrefix="catalog-editable-" />;
export const LoadError: Story = () => <Example idPrefix="catalog-load-error-" initialStatus="loadError" />;
export const SaveError: Story = () => <Example idPrefix="catalog-save-error-" initialStatus="saveError" />;
