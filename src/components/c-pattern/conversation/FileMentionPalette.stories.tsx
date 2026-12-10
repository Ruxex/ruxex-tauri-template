import type { Story } from "@ruxex/component-catalog";

import type { FuzzyFileSearchResult } from "@/protocol";
import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { FileMentionPalette } from "./FileMentionPalette";

export default { title: "C Pattern / Conversation / File Mention Palette" };

const files: FuzzyFileSearchResult[] = [
  {
    root: "/workspace/ruxex",
    path: "src/components/c-pattern/conversation/Composer.tsx",
    match_type: "file",
    file_name: "Composer.tsx",
    score: 200,
    indices: null,
  },
  {
    root: "/workspace/ruxex",
    path: "src/components/c-pattern/conversation/Composer.test.tsx",
    match_type: "file",
    file_name: "Composer.test.tsx",
    score: 150,
    indices: null,
  },
  {
    root: "/workspace/ruxex",
    path: "src/components/b-control/conversation/file-mention.ts",
    match_type: "file",
    file_name: "file-mention.ts",
    score: 100,
    indices: null,
  },
];

export const Results: Story = () => (
  <CatalogSurface>
    <FileMentionPalette disabled={false} files={files} onSelect={() => undefined} />
  </CatalogSurface>
);

export const SearchHint: Story = () => (
  <CatalogSurface>
    <FileMentionPalette disabled={false} files={[]} mode="hint" onSelect={() => undefined} />
  </CatalogSurface>
);

export const Unavailable: Story = () => (
  <CatalogSurface>
    <FileMentionPalette
      disabled={false}
      files={[]}
      mode="unavailable"
      onSelect={() => undefined}
      unavailableMessage="Select a project to search its files."
    />
  </CatalogSurface>
);

export const Loading: Story = () => (
  <CatalogSurface>
    <FileMentionPalette disabled={false} files={[]} isLoading onSelect={() => undefined} />
  </CatalogSurface>
);

export const Empty: Story = () => (
  <CatalogSurface>
    <FileMentionPalette disabled={false} files={[]} onSelect={() => undefined} />
  </CatalogSurface>
);

export const ErrorState: Story = () => (
  <CatalogSurface>
    <FileMentionPalette disabled={false} error={new Error("Search failed")} files={[]} onSelect={() => undefined} />
  </CatalogSurface>
);
