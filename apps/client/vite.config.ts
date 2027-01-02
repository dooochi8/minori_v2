import { reactRouter } from "@react-router/dev/vite";
import { defineConfig, type Plugin } from "vite";

const NEVER_CLOSE_IDLE_CONNECTIONS = 0;

const keepIdleConnections: Plugin = {
  name: "minori:keep-idle-connections",
  configureServer({ httpServer }) {
    if (httpServer !== null && "keepAliveTimeout" in httpServer) httpServer.keepAliveTimeout = NEVER_CLOSE_IDLE_CONNECTIONS;
  },
};

export default defineConfig({
  plugins: [reactRouter(), keepIdleConnections],
  server: {
    proxy: {
      "/api": process.env.MINORI_API_ORIGIN ?? "http://127.0.0.1:8787",
    },
  },
});
