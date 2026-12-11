// @vitest-environment jsdom

import { i18n } from "@/app/i18n";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { v2 } from "@/protocol";
import { TokenUsageSection } from "./TokenUsageSection";

afterEach(cleanup);

const usage: v2.ThreadTokenUsage = {
  total: {
    totalTokens: 123456,
    inputTokens: 100000,
    cachedInputTokens: 12000,
    cacheWriteInputTokens: 1000,
    outputTokens: 23456,
    reasoningOutputTokens: 3456,
  },
  last: {
    totalTokens: 4567,
    inputTokens: 3000,
    cachedInputTokens: 400,
    cacheWriteInputTokens: 100,
    outputTokens: 1567,
    reasoningOutputTokens: 200,
  },
  totalAmount: 1234.56789,
  lastAmount: 0.42,
  modelContextWindow: 200000,
};

describe("TokenUsageSection", () => {
  it("shows compact token counts with an I/O tooltip", () => {
    render(<TokenUsageSection usage={usage} />);

    expect(screen.getByRole("heading", { name: "Token Usage" })).toBeTruthy();
    const summary = screen.getByRole("tooltip");
    expect(summary.textContent).toBe("I/O: 100,000/23,456");
    expect(screen.getByText("123.5k")).toBeTruthy();
    expect(screen.getByTitle("Total amount: 1,234.57").querySelector('[aria-hidden="true"]')?.textContent).toBe(
      "1,234.57",
    );
    expect(screen.queryByText("Latest turn")).toBeNull();
    expect(screen.queryByText("Reasoning")).toBeNull();
    expect(screen.queryByText("Context window")).toBeNull();
  });

  it("hides the section before usage is reported", () => {
    render(<TokenUsageSection usage={null} />);

    expect(screen.queryByRole("heading", { name: "Token Usage" })).toBeNull();
    expect(screen.queryByText("No token usage yet.")).toBeNull();
  });
  it("formats compact token counts using the selected locale", async () => {
    await i18n.changeLanguage("ja");
    render(<TokenUsageSection usage={usage} />);
    expect(screen.getByRole("heading", { name: "トークン使用量" })).toBeTruthy();
    expect(screen.getByRole("tooltip").textContent).toBe("I/O: 100,000/23,456");
    expect(screen.getByText("12.3万")).toBeTruthy();
    expect(screen.getByTitle("合計金額: 1,234.57")).toBeTruthy();
  });
});
