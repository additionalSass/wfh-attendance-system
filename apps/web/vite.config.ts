import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { fileURLToPath } from "node:url";
export default defineConfig(({ mode, command }) => {
  // Read backend development ports only when Vite is serving. Loading the root
  // .env during a build also changes which React runtime Vite bundles.
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const env =
    command === "serve"
      ? loadEnv(mode, root, ["GATEWAY_PORT", "WEB_PORT"])
      : {};
  const port = Number(process.env.WEB_PORT ?? env.WEB_PORT ?? 5173);
  const gatewayPort = Number(
    process.env.GATEWAY_PORT ?? env.GATEWAY_PORT ?? 3000,
  );
  if (
    ![port, gatewayPort].every((v) => Number.isInteger(v) && v > 0 && v < 65536)
  )
    throw new Error("Invalid development port");
  return {
    plugins: [react()],
    build: {
      rolldownOptions: {
        output: {
          // Keep dependency initialization order across manual vendor chunks.
          strictExecutionOrder: true,
          codeSplitting: {
            groups: [
              {
                name: "react-runtime",
                test: /node_modules\/(react|react-dom|scheduler)\//,
                priority: 20,
              },
              {
                name: "vendor",
                test: /node_modules/,
                maxSize: 300000,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      fs: {
        // The monorepo also contains private evidence and service configuration.
        allow: [
          fileURLToPath(new URL("./", import.meta.url)),
          fileURLToPath(new URL("../../node_modules/", import.meta.url)),
        ],
      },
      proxy: {
        "/api": {
          target: `http://127.0.0.1:${gatewayPort}`,
          timeout: 30000,
          proxyTimeout: 30000,
        },
      },
    },
  };
});
