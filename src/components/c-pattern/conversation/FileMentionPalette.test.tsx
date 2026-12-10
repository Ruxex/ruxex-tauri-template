// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FuzzyFileSearchResult } from "@/protocol";
import { FileMentionPalette, type FileMentionPaletteHandle } from "./FileMentionPalette";

function result(path: string): FuzzyFileSearchResult {
  return {
    root: "/workspace/project",
    path,
    match_type: "file",
    file_name: path.split("/").at(-1) ?? path,
    score: 100,
    indices: null,
  };
}

describe("FileMentionPalette", () => {
  afterEach(cleanup);

  it("shows file search guidance without creating selectable options", () => {
    const onActiveOptionChange = vi.fn();
    const onSelect = vi.fn();
    const ref = createRef<FileMentionPaletteHandle>();
    render(
      <FileMentionPalette
        disabled={false}
        files={[]}
        mode="hint"
        onActiveOptionChange={onActiveOptionChange}
        onSelect={onSelect}
        ref={ref}
      />,
    );

    expect(screen.getByText("File search")).toBeTruthy();
    expect(screen.getByText("Type a file name to search")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(onActiveOptionChange).toHaveBeenLastCalledWith(null);

    const preventDefault = vi.fn();
    act(() => ref.current?.handleKeyDown({ key: "Enter", preventDefault }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("shows an unavailable explanation without creating selectable options", () => {
    render(
      <FileMentionPalette
        disabled={false}
        files={[]}
        mode="unavailable"
        unavailableMessage="Select a project to search its files."
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByText("Select a project to search its files.")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("renders result paths and selects the chosen file", () => {
    const onSelect = vi.fn();
    const selected = result("src/components/Composer.tsx");
    render(<FileMentionPalette disabled={false} files={[selected]} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("option", { name: selected.path }));

    expect(onSelect).toHaveBeenCalledWith(selected);
  });

  it("shows loading, no-match, and error states", () => {
    const { rerender } = render(<FileMentionPalette disabled={false} files={[]} isLoading onSelect={vi.fn()} />);
    expect(screen.getByText("Searching files…")).toBeTruthy();

    rerender(<FileMentionPalette disabled={false} files={[]} onSelect={vi.fn()} />);
    expect(screen.getByText("No matching files.")).toBeTruthy();

    rerender(<FileMentionPalette disabled={false} error={new Error("Search failed")} files={[]} onSelect={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("Unable to search files");
  });

  it("does not expose stale results or active descendants while a query is loading", () => {
    const staleFile = result("src/old-result.ts");
    const onActiveOptionChange = vi.fn();
    const onSelect = vi.fn();
    const ref = createRef<FileMentionPaletteHandle>();
    const { rerender } = render(
      <FileMentionPalette
        disabled={false}
        files={[staleFile]}
        onActiveOptionChange={onActiveOptionChange}
        onSelect={onSelect}
        ref={ref}
      />,
    );
    expect(screen.getByRole("option", { name: staleFile.path })).toBeTruthy();

    rerender(
      <FileMentionPalette
        disabled={false}
        files={[staleFile]}
        isLoading
        onActiveOptionChange={onActiveOptionChange}
        onSelect={onSelect}
        ref={ref}
      />,
    );

    expect(screen.getByRole("status").textContent).toContain("Searching files");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(onActiveOptionChange).toHaveBeenLastCalledWith(null);

    const preventDefault = vi.fn();
    act(() => ref.current?.handleKeyDown({ key: "Enter", preventDefault }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("moves the active option and selects it with keyboard keys", () => {
    const onSelect = vi.fn();
    const onActiveOptionChange = vi.fn();
    const ref = createRef<FileMentionPaletteHandle>();
    render(
      <FileMentionPalette
        disabled={false}
        files={[result("src/App.tsx"), result("src/main.tsx")]}
        onActiveOptionChange={onActiveOptionChange}
        onSelect={onSelect}
        ref={ref}
      />,
    );

    expect(screen.getByRole("option", { name: "src/App.tsx" }).getAttribute("data-active")).toBe("true");
    act(() => ref.current?.handleKeyDown({ key: "ArrowDown", preventDefault: vi.fn() }));
    expect(screen.getByRole("option", { name: "src/main.tsx" }).getAttribute("data-active")).toBe("true");
    act(() => ref.current?.handleKeyDown({ key: "Enter", preventDefault: vi.fn() }));
    expect(onSelect).toHaveBeenCalledWith(result("src/main.tsx"));
    expect(onActiveOptionChange).toHaveBeenLastCalledWith("file-mention-option-1");
  });

  it("dismisses when Escape is pressed", () => {
    const onDismiss = vi.fn();
    const ref = createRef<FileMentionPaletteHandle>();
    render(
      <FileMentionPalette
        disabled={false}
        files={[result("src/App.tsx")]}
        onDismiss={onDismiss}
        onSelect={vi.fn()}
        ref={ref}
      />,
    );

    act(() => ref.current?.handleKeyDown({ key: "Escape", preventDefault: vi.fn() }));

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("does not select files while disabled", () => {
    const onSelect = vi.fn();
    const ref = createRef<FileMentionPaletteHandle>();
    render(<FileMentionPalette disabled files={[result("src/App.tsx")]} onSelect={onSelect} ref={ref} />);

    fireEvent.click(screen.getByRole("option", { name: "src/App.tsx" }));
    act(() => ref.current?.handleKeyDown({ key: "Enter", preventDefault: vi.fn() }));

    expect(onSelect).not.toHaveBeenCalled();
  });
});
