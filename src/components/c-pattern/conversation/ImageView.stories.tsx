import type { Story } from "@ruxex/component-catalog";

import { ImageGallery, ImageView } from "./ImageView";

export default { title: "C Pattern / Conversation / Image View" };

const imageDataUrl =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='96'%3E%3Crect width='160' height='96' fill='%233b82f6'/%3E%3C/svg%3E";

export const DataImage: Story = () => <ImageView url={imageDataUrl} />;

export const DisallowedSource: Story = () => <ImageView url="http://example.invalid/image.png" />;

const sampleImages = [
  "#315a91",
  "#7b5a83",
  "#477966",
  "#a67248",
  "#426b85",
  "#986264",
  "#687b4b",
  "#675b91",
  "#487b79",
  "#8b7147",
].map((color, index) => ({
  id: `sample-${index}`,
  url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="${color}"/><rect x="44" y="40" width="552" height="320" rx="12" fill="white" opacity=".14"/><text x="320" y="210" text-anchor="middle" font-family="sans-serif" font-size="52" fill="white">Preview ${index + 1}</text></svg>`)}`,
}));

export const MultipleImages: Story = () => (
  <div className="max-w-2xl p-4">
    <ImageGallery images={sampleImages.slice(0, 4)} />
  </div>
);

export const TenImages: Story = () => (
  <div className="max-w-2xl p-4">
    <ImageGallery images={sampleImages} />
  </div>
);
