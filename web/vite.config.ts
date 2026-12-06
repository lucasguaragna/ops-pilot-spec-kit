import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { resolveBasePath } from "./config/base-path.ts";

// Every asset URL starts at the base path. It comes from OPSPILOT_WEB_BASE at build time and
// defaults to /opspilot/; the Pages workflow builds with /<repository-name>/.
const base = resolveBasePath(process.env);
if (!base.ok) throw new Error(`OPSPILOT_WEB_BASE: ${base.reason}`);

export default defineConfig({
  plugins: [react()],
  base: base.value,
  server: { port: 5173 },
});
