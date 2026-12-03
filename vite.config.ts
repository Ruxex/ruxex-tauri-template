import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    setupFiles: ["./src/test-setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/**/*.stories.tsx",
        "src/protocol/generated/**",
        "src/test-setup.ts",
        "src/test-support/**",
      ],
      reporter: ["text", "html", "lcov"],
      reportsDirectory: "./coverage",
    },
    exclude: [
      "e2e/**",
      "fixtures/dummy-home/**/*.spec.ts",
      "fixtures/marketplace-home/**/*.spec.ts",
      "artifact-tool/**",
      "**/target/**",
      "src-tauri/resources/ruxex-package/**",
      "**/.d/**",
      "**/node_modules/**",
    ],
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/target/**"],
    },
  },
});
