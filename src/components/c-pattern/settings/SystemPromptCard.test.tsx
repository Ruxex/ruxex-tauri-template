// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readSystemPrompt = vi.hoisted(() => vi.fn());
const updateSystemPrompt = vi.hoisted(() => vi.fn());

vi.mock("@/platform/native", () => ({
  readSystemPrompt,
  updateSystemPrompt,
}));

import defaultSystemPrompt from "./default-system-prompt.md?raw";
import { SystemPromptCard } from "./SystemPromptCard";

describe("SystemPromptCard", () => {
  afterEach(cleanup);

  beforeEach(() => {
    readSystemPrompt.mockReset().mockResolvedValue("Existing prompt");
    updateSystemPrompt.mockReset().mockResolvedValue(undefined);
  });

  it("loads and saves the system prompt", async () => {
    render(<SystemPromptCard />);

    const prompt = await screen.findByRole("textbox", { name: "System prompt" });
    expect(prompt).toHaveProperty("value", "Existing prompt");
    fireEvent.change(prompt, { target: { value: "Updated prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));

    await waitFor(() => expect(updateSystemPrompt).toHaveBeenCalledWith("Updated prompt"));
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("restores the default as a draft without saving automatically", async () => {
    render(<SystemPromptCard />);

    const prompt = await screen.findByRole("textbox", { name: "System prompt" });
    fireEvent.click(screen.getByRole("button", { name: "Restore default" }));

    expect(prompt).toHaveProperty("value", defaultSystemPrompt);
    expect(updateSystemPrompt).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));
    await waitFor(() => expect(updateSystemPrompt).toHaveBeenCalledWith(defaultSystemPrompt));
  });

  it("shows a load error when the saved prompt cannot be read", async () => {
    readSystemPrompt.mockRejectedValue(new Error("unavailable"));
    render(<SystemPromptCard />);
    expect(await screen.findByText("Unable to load the system prompt.")).toBeTruthy();
    expect(updateSystemPrompt).not.toHaveBeenCalled();
  });

  it("keeps a failed save as an editable draft", async () => {
    updateSystemPrompt.mockRejectedValue(new Error("unavailable"));
    render(<SystemPromptCard />);
    const prompt = await screen.findByRole("textbox", { name: "System prompt" });
    fireEvent.change(prompt, { target: { value: "Draft prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));
    expect(await screen.findByText("Unable to save the system prompt.")).toBeTruthy();
    expect(prompt).toHaveProperty("value", "Draft prompt");
    expect((screen.getByRole("button", { name: "Save system prompt" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
