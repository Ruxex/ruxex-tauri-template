import { access, mkdir, readdir, rm, stat, unlink } from "node:fs/promises";
import { spawn } from "node:child_process";
import { isAbsolute, join, resolve } from "node:path";

import { ArtifactToolError } from "./a1-range.mjs";

const MAX_RENDERED_PAGE_BYTES = 24 * 1024 * 1024;
const MAX_RENDERED_TOTAL_BYTES = 128 * 1024 * 1024;
const RENDER_TIMEOUT_MS = 180_000;

function error(code, message) {
  return new ArtifactToolError(code, message);
}

async function runPoppler(command, args) {
  return new Promise((resolvePromise, reject) => {
    let output = "";
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      reject(error("render_timeout", "PDF rendering exceeded the 180 second limit"));
    }, RENDER_TIMEOUT_MS);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      output += chunk;
      if (Buffer.byteLength(output) > 64 * 1024) {
        child.kill();
        reject(error("render_output_limit", "PDF renderer diagnostic output exceeded the limit"));
      }
    });
    child.on("error", (cause) => {
      clearTimeout(timer);
      reject(error("render_runtime_error", `could not start bundled Poppler: ${cause.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise();
      else reject(error("render_error", `bundled Poppler could not render the PDF (exit ${code}): ${output.trim()}`));
    });
  });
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

  const runtimeBin = process.env.RUXEX_RUNTIME_BIN_DIR;
  const runtimeRoot = process.env.RUXEX_RUNTIME_ROOT;
  if (!runtimeBin || !runtimeRoot || resolve(runtimeBin) !== join(resolve(runtimeRoot), "bin/override")) {
    throw error("missing_runtime_resource", "bundled Poppler runtime paths are not configured");
  }
  const manifestPath = join(resolve(runtimeRoot), "runtime-manifest.json");
  const pdftoppm = join(resolve(runtimeBin), process.platform === "win32" ? "pdftoppm.exe" : "pdftoppm");
  try {
    await access(manifestPath);
    const renderer = await stat(pdftoppm);
    if (!renderer.isFile()) throw new Error("not a file");
  } catch {
    throw error("missing_runtime_resource", "bundled Poppler executable or runtime manifest is missing");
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

  const prefix = join(destination, "page");
  try {
    await runPoppler(pdftoppm, [
      "-png", "-r", String(dpi), "-f", "1", "-l", String(pageCount), resolve(sourcePath), prefix,
    ]);
    const entries = await readdir(destination);
    const pages = entries
      .filter((name) => /^page-\d+\.png$/u.test(name))
      .sort((left, right) => Number(left.match(/\d+/u)[0]) - Number(right.match(/\d+/u)[0]))
      .map((name) => join(destination, name));
    if (pages.length !== pageCount) {
      throw error("render_validation_failed", `PDF renderer created ${pages.length} page images; expected ${pageCount}`);
    }
    let totalBytes = 0;
    for (const page of pages) {
      const image = await stat(page);
      if (!image.isFile() || image.size === 0 || image.size > MAX_RENDERED_PAGE_BYTES) {
        throw error("render_output_limit", `rendered page image is empty or exceeds 24 MiB: ${page}`);
      }
      totalBytes += image.size;
    }
    if (totalBytes > MAX_RENDERED_TOTAL_BYTES) {
      throw error("render_output_limit", "rendered PDF page images exceed 128 MiB total");
    }
    return { pages, dpi, outputDir: destination, bytes: totalBytes };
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
