// Serves the real app page, started by `start.ts` with a stand-in backend.
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  clearScreen: false,
  server: { port: 1430, strictPort: true },
  plugins: [
    {
      name: "ui-checks-entry",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replace("/src/main.ts", "/ui-checks/start.ts"),
      },
    },
  ],
});
