import { defineConfig } from "vite";
export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/birdesk": "http://127.0.0.1:8090",
      "/api": "http://127.0.0.1:8090",
      "/smartassist": "http://127.0.0.1:8090",
      "/healthz": "http://127.0.0.1:8090",
      "/readyz": "http://127.0.0.1:8090",
    },
  },
  build: { sourcemap: false, target: "es2022" },
});
