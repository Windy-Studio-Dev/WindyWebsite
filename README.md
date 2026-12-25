# WindyWebsite

**WindyStudio（龙卷风工作室）** 官网 —— 基于 Astro 的静态站点，托管于 Cloudflare Pages。

## 技术栈

- **Astro 7** —— 静态站点生成（SSG），零 JS 运行时开销
- **Material Design 3** —— `@material/web` 官方 Web Components + `@material/material-color-utilities` 生成的 M3 色板
- **Markdown 内容** —— `src/content/blog/` 与 `src/content/xe/`，写 Markdown 即发布
- **lucide-astro** —— 开源图标库（浅色主题默认 + 深色主题切换，无 emoji）

## 结构

```
├── astro.config.mjs        # Astro 配置（static 输出，site=windybbs.dpdns.org）
├── package.json            # 依赖与脚本（dev / build / preview）
├── public/
│   ├── _headers            # Cloudflare Pages 安全响应头
│   ├── assets/icon.png     # 站点图标（同时是组织 Logo）
│   └── images/             # 博客与 Xe 文章图片
├── src/
│   ├── content/
│   │   ├── blog/           # WindyBlog 文章（Markdown）
│   │   └── xe/             # Xe笑传之澄迟办 文章（Markdown）
│   ├── content.config.ts   # 内容集合配置（Content Layer）
│   ├── data/site.ts        # 项目 / 时间线数据
│   ├── layouts/Layout.astro# 统一布局（header / footer / 主题切换）
│   ├── pages/              # 路由（首页 / blog / xe / 404 / 文章详情）
│   └── styles/global.css   # 全局样式（M3 tokens、浅色默认 / 深色切换）
└── Archive/Xe-hero-exploits# Xe-hero-exploits 原始归档（保留）
```

## 写文章（Markdown）

在 `src/content/blog/` 或 `src/content/xe/` 新建 `.md` 文件，头部写 frontmatter：

```md
---
title: 文章标题
date: 2026-12-05
description: 一句话摘要（可选）
tags: [标签1, 标签2]（可选）
---

正文用 Markdown 写，图片放 `public/images/` 下，引用 `/images/...` 路径。
```

推送到 `main` 分支即自动构建发布。

## 本地开发

```bash
npm install
npm run dev       # 开发服务器（热更新）
npm run build     # 构建到 dist/
npm run preview   # 本地预览构建产物
```

## 部署（Cloudflare Pages 自动构建）

1. Cloudflare Dashboard → **Workers & Pages** → 项目 **windywebsite**
2. 关联 GitHub 仓库 **Windy-Studio-Dev/WindyWebsite**（分支 `main`）
3. 构建设置：
   - **Build command（构建命令）**：`npm run build`
   - **Build output directory（输出目录）**：`dist`
4. 每次 `git push` 到 `main` 自动触发构建部署
5. 访问 **https://windybbs.dpdns.org**（另有默认域名 `windywebsite.pages.dev`）

## 许可

本仓库采用 **双许可**：

- **代码**（Astro / HTML / CSS / JS 等源码）→ [MIT](LICENSE)
- **内容**（博客文章、截图、归档等非代码素材）→ [CC BY-NC 4.0](LICENSE-CONTENT)

---

© WindyStudio · 龙卷风工作室 · Tiny ideas, Big winds.