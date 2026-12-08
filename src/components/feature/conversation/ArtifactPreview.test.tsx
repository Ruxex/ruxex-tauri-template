// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { i18n } from "@/app/i18n";

const previewArtifact = vi.hoisted(() => vi.fn());
const openArtifact = vi.hoisted(() => vi.fn());
const saveArtifact = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());

vi.mock("@/platform/native", () => ({
  openArtifact,
  previewArtifact,
  saveArtifact,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save }));

import { ArtifactPreview } from "./ArtifactPreview";

describe("ArtifactPreview", () => {
  afterEach(() => {
    cleanup();
    previewArtifact.mockReset();
    openArtifact.mockReset();
    saveArtifact.mockReset();
    save.mockReset();
  });

  it("shows a loading state while the preview is generated", () => {
    previewArtifact.mockReturnValue(new Promise(() => {}));

    render(<ArtifactPreview path="/workspace/report.xlsx" />);

    expect(screen.getByRole("status", { name: "Loading artifact preview" })).toBeTruthy();
  });

  it("renders the generated image and dimensions", async () => {
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64,preview",
      format: "xlsx",
      sheets: 2,
      rows: 4,
      columns: 3,
      byteSize: 128,
      pages: [],
      diagnostics: [],
    });

    render(<ArtifactPreview path="/workspace/report.xlsx" />);

    expect((await screen.findByRole("img", { name: "Artifact preview" })).getAttribute("src")).toBe(
      "data:image/svg+xml;base64,preview",
    );
    expect(screen.getByText("2 sheets · 4 rows · 3 columns")).toBeTruthy();
  });

  it("shows an accessible error without breaking the parent activity", async () => {
    previewArtifact.mockRejectedValue(new Error("Preview is unavailable."));

    render(<ArtifactPreview path="/workspace/report.xlsx" />);

    expect((await screen.findByRole("alert")).textContent).toContain("Preview is unavailable.");
  });

  it("describes a presentation preview as slides", async () => {
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64,preview",
      format: "pptx",
      sheets: 3,
      rows: 8,
      columns: 1,
      byteSize: 256,
      pages: [],
      diagnostics: [],
    });

    render(<ArtifactPreview path="/workspace/deck.pptx" />);

    expect(await screen.findByText("3 slides · 8 text lines")).toBeTruthy();
  });

  it("shows the first page and page count from a paged preview", async () => {
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64:first-page",
      format: "pdf",
      sheets: 2,
      rows: 4,
      columns: 1,
      byteSize: 512,
      diagnostics: [],
      pages: [
        {
          label: "Page 1",
          dataUrl: "data:image/svg+xml;base64:first-page",
          width: 640,
          height: 480,
          diagnostics: [],
        },
        {
          label: "Page 2",
          dataUrl: "data:image/svg+xml;base64:second-page",
          width: 640,
          height: 480,
          diagnostics: [],
        },
      ],
    });

    render(<ArtifactPreview path="/workspace/report.pdf" />);

    expect(await screen.findByText("2 pages · 512 bytes")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Artifact preview" }).getAttribute("src")).toBe(
      "data:image/svg+xml;base64:first-page",
    );
  });

  it("opens the source file and saves a user-selected copy", async () => {
    save.mockResolvedValue("/tmp/report.pdf");
    saveArtifact.mockResolvedValue("/tmp/report.pdf");
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64:preview",
      format: "pdf",
      sheets: 1,
      rows: 1,
      columns: 1,
      byteSize: 64,
      diagnostics: [],
      pages: [],
    });

    render(<ArtifactPreview path="/workspace/report.pdf" />);

    await screen.findByRole("button", { name: "Open artifact file" });
    screen.getByRole("button", { name: "Open artifact file" }).click();
    screen.getByRole("button", { name: "Save a copy of the artifact" }).click();

    expect(openArtifact).toHaveBeenCalledWith("/workspace/report.pdf");
    await waitFor(() => {
      expect(saveArtifact).toHaveBeenCalledWith("/workspace/report.pdf", "/tmp/report.pdf");
    });
  });

  it("does not save when the destination dialog is cancelled", async () => {
    save.mockResolvedValue(null);
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64,preview",
      format: "pdf",
      sheets: 1,
      rows: 1,
      columns: 1,
      byteSize: 64,
      diagnostics: [],
      pages: [],
    });
    render(<ArtifactPreview path="/workspace/report.pdf" />);
    (await screen.findByRole("button", { name: "Save a copy of the artifact" })).click();
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(saveArtifact).not.toHaveBeenCalled();
  });

  it("shows a save error while retaining the preview", async () => {
    save.mockResolvedValue("/tmp/report.pdf");
    saveArtifact.mockRejectedValue(new Error("Write failed"));
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64,preview",
      format: "pdf",
      sheets: 1,
      rows: 1,
      columns: 1,
      byteSize: 64,
      diagnostics: [],
      pages: [],
    });
    render(<ArtifactPreview path="/workspace/report.pdf" />);
    (await screen.findByRole("button", { name: "Save a copy of the artifact" })).click();
    expect((await screen.findByRole("alert")).textContent).toContain("Write failed");
    expect(screen.getByRole("img", { name: "Artifact preview" })).toBeTruthy();
  });
  it("localizes count captions and controls while retaining preview diagnostics", async () => {
    await i18n.changeLanguage("ja");
    previewArtifact.mockResolvedValue({
      mimeType: "image/svg+xml",
      dataUrl: "data:image/svg+xml;base64,preview",
      format: "xlsx",
      sheets: 2,
      rows: 4000,
      columns: 3,
      byteSize: 128,
      pages: [
        {
          label: "Server page label",
          dataUrl: "data:image/svg+xml;base64,preview",
          width: 640,
          height: 480,
          diagnostics: [],
        },
      ],
      diagnostics: ["External diagnostic"],
    });
    render(<ArtifactPreview path="/workspace/report.xlsx" />);
    expect(await screen.findByText("2 シート · 4,000 行 · 3 列")).toBeTruthy();
    expect(screen.getByText("· 1 件の診断")).toBeTruthy();
    expect(screen.getByRole("button", { name: "成果物のファイルを開く" })).toBeTruthy();
    expect(screen.getByText("External diagnostic")).toBeTruthy();
  });
});
