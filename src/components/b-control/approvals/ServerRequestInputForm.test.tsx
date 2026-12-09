// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { v2 } from "@/protocol";
import { ServerRequestInputForm } from "./ServerRequestInputForm";

const questions: v2.ToolRequestUserInputQuestion[] = [
  { id: "workspace", header: "Workspace", question: "Which workspace?", isOther: false, isSecret: false, options: [] },
];

describe("ServerRequestInputForm", () => {
  afterEach(cleanup);

  it("submits answers for required text questions", () => {
    const onSubmit = vi.fn();
    render(<ServerRequestInputForm disabled={false} onSubmit={onSubmit} questions={questions} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Which workspace?" }), {
      target: { value: "the workspace cache" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(onSubmit).toHaveBeenCalledWith({ workspace: { answers: ["the workspace cache"] } });
  });
});
