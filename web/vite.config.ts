import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The war room is published under /opspilot/ of a static site, so every asset URL starts there.
export default defineConfig({
  plugins: [react()],
  base: "/opspilot/",
  server: { port: 5173 },
});
