// Also emit a CommonJS bundle so the Hardhat tests (CommonJS) can import the rules.
import { build } from "esbuild";
await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/index.cjs",
  logLevel: "warning",
});
