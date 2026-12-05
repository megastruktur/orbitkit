import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ["browser"] },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
    // jsdom has no WAAPI; svelte ≥5.60 runs `transition:` directives through
    // element.animate — stub it before components load (see test-fixtures/
    // vitest-setup.ts).
    setupFiles: ["src/test-fixtures/vitest-setup.ts"],
  },
});
