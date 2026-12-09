import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // the FHEVM mock (local development only) imports the Node build of the relayer SDK;
    // the web build exports the same classes and runs in the browser
    alias: { "@zama-fhe/relayer-sdk/node": "@zama-fhe/relayer-sdk/web" },
  },
  // the relayer SDK ships WASM and workers; let Vite serve them as they are
  optimizeDeps: { exclude: ["@zama-fhe/relayer-sdk", "@fhevm/mock-utils"] },
  // the sealing worker loads the SDK, which splits into chunks and starts workers of its own
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  server: { port: 5173, host: "127.0.0.1" },
});
