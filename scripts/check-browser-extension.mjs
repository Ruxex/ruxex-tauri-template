import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const manifest = JSON.parse(read("browser-extension/manifest.json"));

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.background?.service_worker, "service-worker.js");
assert.equal(manifest.permissions.includes("nativeMessaging"), true);
assert.equal(manifest.permissions.includes("activeTab"), true);
assert.equal(manifest.host_permissions, undefined);
assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);

const publicKeyDer = Buffer.from(manifest.key, "base64");
const hash = createHash("sha256").update(publicKeyDer).digest();
const extensionId = [...hash.subarray(0, 16)]
  .map((byte) => [byte >> 4, byte & 0x0f].map((nibble) => String.fromCharCode(97 + nibble)).join(""))
  .join("");

const nativeSource = read("src-tauri/src/browser_use.rs");
const serviceWorker = read("browser-extension/service-worker.js");
assert.match(nativeSource, new RegExp('EXTENSION_ID: &str = "' + extensionId + '"'));
assert.match(serviceWorker, /com\.ruxex\.browser/);

for (const path of [
  "browser-extension/service-worker.js",
  "browser-extension/content.js",
  "browser-extension/popup.js",
]) {
  const result = spawnSync(process.execPath, ["--check", resolve(root, path)], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || "JavaScript syntax check failed: " + path);
}

process.stdout.write("Browser extension manifest, Native Messaging ID, and JavaScript syntax are valid.\n");

\n