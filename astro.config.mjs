// @ts-check
import { defineConfig } from "astro/config";

export default defineConfig({
  // 静态输出（SSG），适配 Cloudflare Pages
  output: "static",
  site: "https://windybbs.dpdns.org",
  // Markdown 支持
  markdown: {
    shikiConfig: {
      theme: "github-light",
    },
  },
  vite: {
    build: {
      assetsInlineLimit: 4096,
    },
  },
});