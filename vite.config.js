import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api/megasena": {
        target: "https://servicebus2.caixa.gov.br",
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/megasena/, "/portaldeloterias/api/megasena"),
      },
    },
  },
});
