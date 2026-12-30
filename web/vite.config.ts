import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
export default defineConfig(({ mode }) => ({
    define: {
      __APP_VERSION__: JSON.stringify(version),
      "import.meta.env.ANDROID_BUILD": mode === "android",
      "import.meta.env.WEB_ONLY": mode !== "android",
    },
    plugins: [react(), tailwindcss()],
    server: {
      proxy: { "/api": "http://127.0.0.1:4180" },
    },
    preview: {
      proxy: { "/api": "http://127.0.0.1:4180" },
    },
}));
