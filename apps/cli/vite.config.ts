import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: "src/main.ts",
    outDir: "dist",
    rollupOptions: { output: { entryFileNames: "main.js", banner: "#!/usr/bin/env node" } },
  },
  // Bundle the workspace packages; keep the TypeScript compiler external.
  ssr: { noExternal: [/^@sca\//] },
});
