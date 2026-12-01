import { mkdir, readdir, rm, stat, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import { ArtifactToolError } from "./a1-range.mjs";
import { runEngine } from "./engine-client.mjs";

const MAX_RENDERED_PAGE_BYTES = 24 * 1024 * 1024;
const MAX_RENDERED_TOTAL_BYTES = 128 * 1024 * 1024;

function error(code, message) {
  return new ArtifactToolError(code, message);
}

export async function renderPdf(sourcePath, pageCount, { outputDir, dpi = 144 } = {}) {
  if (typeof outputDir !== "string" || !isAbsolute(outputDir)) {
    throw error("invalid_render_options", "PDF render outputDir must be an absolute path");
  }
  if (!Number.isInteger(dpi) || dpi < 36 || dpi > 600) {
    throw error("invalid_render_options", "PDF render DPI must be an integer between 36 and 600");
  }
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw error("invalid_pdf", "PDF must contain at least one page before rendering");
  }

  const destination = resolve(outputDir);
  let createdDestination = false;
  try {
    await mkdir(destination);
    createdDestination = true;
  } catch (cause) {
    if (cause.code !== "EEXIST") throw cause;
    const entries = await readdir(destination).catch(() => null);
    if (!entries) throw error("invalid_render_options", "PDF render outputDir must be a directory");
    if (entries.length > 0) throw error("output_exists", "PDF render outputDir must be empty");
  }

  try {
    const result = await runEngine({
      version: 1,
      operation: "pdf_render",
      input_path: resolve(sourcePath),
      output_dir: destination,
      dpi,
    });
    if (!Array.isArray(result.pages) || result.pages.length !== pageCount) {
      throw error(
        "render_validation_failed",
        `PDF renderer created ${result.pages?.length ?? 0} page images; expected ${pageCount}`,
      );
    }
    let totalBytes = 0;
    for (const [index, page] of result.pages.entries()) {
      const expected = join(destination, `page-${index + 1}.png`);
      if (resolve(page) !== expected) {
        throw error("render_validation_failed", "PDF renderer returned an unexpected page image path");
      }
      const image = await stat(page);
      if (!image.isFile() || image.size === 0 || image.size > MAX_RENDERED_PAGE_BYTES) {
        throw error("render_output_limit", `rendered page image is empty or exceeds 24 MiB: ${page}`);
      }
      totalBytes += image.size;
    }
    if (totalBytes > MAX_RENDERED_TOTAL_BYTES) {
      throw error("render_output_limit", "rendered PDF page images exceed 128 MiB total");
    }
    return { pages: result.pages, dpi, outputDir: destination, bytes: totalBytes };
  } catch (cause) {
    if (createdDestination) await rm(destination, { recursive: true, force: true }).catch(() => {});
    else {
      const partial = await readdir(destination).catch(() => []);
      await Promise.all(partial
        .filter((name) => /^page-\d+\.png$/u.test(name))
        .map((name) => unlink(join(destination, name)).catch(() => {})));
    }
    throw cause;
  }
}
