import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// WEB_PORT and API_PORT come from the environment, so several copies can run side by side.
export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 3001}` },
  },
});
