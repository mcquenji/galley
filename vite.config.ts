import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://localhost:3000";

export default defineConfig({
  root: "src/web",
  publicDir: "../../public",
  build: { outDir: "../../dist/public", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/api": { target: server, ws: true },
      "/drawio": server,
      "/pdfjs": server,
      "/mcp": server,
      "/.well-known": server,
    },
  },
});
