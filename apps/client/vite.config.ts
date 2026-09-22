import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [reactRouter()],
  server: {
    proxy: {
      "/api": process.env.MINORI_API_ORIGIN ?? "http://127.0.0.1:8787",
    },
  },
});
