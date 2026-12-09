import type { Story } from "@ruxex/component-catalog";

import { ImageGallery, ImageView } from "./ImageView";

export default { title: "C Pattern / Conversation / Image View" };

const imageDataUrl =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='96'%3E%3Crect width='160' height='96' fill='%233b82f6'/%3E%3C/svg%3E";

// DataImage demonstrates an inline SVG supplied through a data: URL, not an image-size variant.
export const DataImage: Story = () => <ImageView url={imageDataUrl} />;

export const DisallowedSource: Story = () => <ImageView url="http://example.invalid/image.png" />;

function imagePattern(width: number, height: number, label: string, color: string) {
  const fontSize = Math.round(Math.min(width, height) / 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" fill="white">${label}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const SmallImage: Story = () => <ImageView url={imagePattern(160, 90, "Small 160 × 90", "#477966")} />;

export const LargeImage: Story = () => <ImageView url={imagePattern(2560, 1440, "Large 2560 × 1440", "#315a91")} />;

export const Widescreen16x9: Story = () => <ImageView url={imagePattern(1600, 900, "16:9", "#7b5a83")} />;

export const Standard4x3: Story = () => <ImageView url={imagePattern(1200, 900, "4:3", "#a67248")} />;

export const SquareImage: Story = () => <ImageView url={imagePattern(1200, 1200, "1:1", "#426b85")} />;

export const PortraitImage: Story = () => <ImageView url={imagePattern(900, 1600, "Portrait 9:16", "#986264")} />;

export const PanoramicImage: Story = () => <ImageView url={imagePattern(2400, 800, "Panorama 3:1", "#687b4b")} />;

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
