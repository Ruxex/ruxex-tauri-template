import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { ArtifactToolError } from "../a1-range.mjs";

export async function imageSourceBytes(src) {
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    if (comma < 0) throw new ArtifactToolError("invalid_image", "image data URI is malformed");
    const header = src.slice(0, comma);
    const body = src.slice(comma + 1);
    return header.endsWith(";base64") ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body));
  }
  return readFile(src);
}

export async function imagePlacement(src, options = {}) {
  const { fit = "fill", crop, ...position } = options;
  if (!["fill", "contain", "cover"].includes(fit)) {
    throw new ArtifactToolError("unsupported_image_fit", `unsupported image fit mode: ${fit}`);
  }
  const cropEdges = await resolveImageCrop(src, crop);
  if (fit !== "contain") return position;
  const metadata = await sharp(await imageSourceBytes(src)).metadata();
  if (!metadata.width || !metadata.height) {
    throw new ArtifactToolError("invalid_image", "image dimensions could not be read for contain fitting");
  }
  const sourceWidth = metadata.width * (1 - cropEdges.left - cropEdges.right);
  const sourceHeight = metadata.height * (1 - cropEdges.top - cropEdges.bottom);
  const scale = Math.min(position.w / sourceWidth, position.h / sourceHeight);
  const w = sourceWidth * scale;
  const h = sourceHeight * scale;
  return { ...position, x: position.x + (position.w - w) / 2, y: position.y + (position.h - h) / 2, w, h };
}

export function normalizeImageCrop(crop = {}) {
  const result = {};
  for (const edge of ["left", "top", "right", "bottom"]) {
    const value = crop?.[edge] ?? 0;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1) {
      result[edge] = value;
    } else if (typeof value === "string" && /^(?:\d+(?:\.\d+)?%|\d+(?:\.\d+)?px)$/.test(value.trim())) {
      result[edge] = value.trim();
    } else {
      throw new ArtifactToolError("invalid_image_crop", "image crop edges must be fractions, percentages, or pixel insets");
    }
  }
  for (const [first, second] of [["left", "right"], ["top", "bottom"]]) {
    if (typeof result[first] === "number" && typeof result[second] === "number" && result[first] + result[second] >= 1) {
      throw new ArtifactToolError("invalid_image_crop", "image crop must leave a non-empty source area");
    }
  }
  return result;
}

async function resolveImageCrop(src, crop = {}) {
  const input = normalizeImageCrop(crop);
  if (Object.values(input).every((value) => typeof value === "number")) return input;
  const metadata = await sharp(await imageSourceBytes(src)).metadata();
  if (!metadata.width || !metadata.height) throw new ArtifactToolError("invalid_image", "image dimensions could not be read for crop");
  const result = {};
  for (const edge of ["left", "top", "right", "bottom"]) {
    const value = input[edge];
    result[edge] = typeof value === "number" ? value : value.endsWith("%")
      ? Number.parseFloat(value) / 100
      : Number.parseFloat(value) / (edge === "left" || edge === "right" ? metadata.width : metadata.height);
    if (result[edge] < 0 || result[edge] >= 1) throw new ArtifactToolError("invalid_image_crop", "image crop edges must remove less than the full source dimension");
  }
  if (result.left + result.right >= 1 || result.top + result.bottom >= 1) {
    throw new ArtifactToolError("invalid_image_crop", "image crop must leave a non-empty source area");
  }
  return result;
}

export function resolveImageBorderRadius(value, dimension) {
  if (typeof value === "number") return Math.min(value, dimension / 2);
  if (typeof value !== "string") return 0;
  const tokens = { "rounded-sm": 4, "rounded": 8, "rounded-md": 8, "rounded-lg": 12, "rounded-xl": 16, "rounded-2xl": 24, "rounded-3xl": 32, "rounded-full": dimension / 2 };
  return Math.min(tokens[value] ?? 0, dimension / 2);
}

export async function exportedImageSource(src, options = {}) {
  const { fit = "fill", crop, ...position } = options;
  normalizeImageCrop(crop);
  if (!["fill", "contain", "cover"].includes(fit)) throw new ArtifactToolError("unsupported_image_fit", `unsupported image fit mode: ${fit}`);
  return { src, position };
}

export async function renderedImageSource(src, options = {}) {
  const { fit = "fill", crop, ...position } = options;
  const edges = await resolveImageCrop(src, crop);
  const input = await imageSourceBytes(src);
  const metadata = await sharp(input).metadata();
  if (!metadata.width || !metadata.height) throw new ArtifactToolError("invalid_image", "image dimensions could not be read");
  const left = Math.round(metadata.width * edges.left);
  const top = Math.round(metadata.height * edges.top);
  const width = Math.max(1, metadata.width - left - Math.round(metadata.width * edges.right));
  const height = Math.max(1, metadata.height - top - Math.round(metadata.height * edges.bottom));
  let pipeline = sharp(input).extract({ left, top, width, height });
  if (fit === "cover") pipeline = pipeline.resize(Math.max(1, Math.round(position.w)), Math.max(1, Math.round(position.h)), { fit: "cover" });
  const outputFormat = metadata.format === "jpeg" ? "jpeg" : metadata.format === "webp" ? "webp" : "png";
  const bytes = await pipeline.toFormat(outputFormat).toBuffer();
  return { src: `data:image/${outputFormat};base64,${bytes.toString("base64")}`, position };
}

export async function pptxImageCrop(src, options = {}) {
  const crop = await resolveImageCrop(src, options.crop);
  const fit = options.fit ?? "fill";
  if (fit === "fill" || fit === "contain") return crop;
  const metadata = await sharp(await imageSourceBytes(src)).metadata();
  if (!metadata.width || !metadata.height || !options.w || !options.h) return crop;
  const sourceWidth = metadata.width * (1 - crop.left - crop.right);
  const sourceHeight = metadata.height * (1 - crop.top - crop.bottom);
  const sourceAspect = sourceWidth / sourceHeight;
  const targetAspect = options.w / options.h;
  if (sourceAspect > targetAspect) {
    const extra = (1 - targetAspect / sourceAspect) * (1 - crop.left - crop.right);
    crop.left += extra / 2;
    crop.right += extra / 2;
  } else if (sourceAspect < targetAspect) {
    const extra = (1 - sourceAspect / targetAspect) * (1 - crop.top - crop.bottom);
    crop.top += extra / 2;
    crop.bottom += extra / 2;
  }
  return crop;
}
