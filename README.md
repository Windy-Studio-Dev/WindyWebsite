# 🍃 WindyWebsite

**WindyStudio（风中工作室）** 官网 —— 纯静态站点，托管于 Cloudflare Pages。

## 结构

```
├── index.html       # 主页（项目 / 博客入口 / 关于）
├── 404.html         # 404 页
├── _headers         # Cloudflare Pages 安全响应头
├── assets/          # 图标、壁纸
├── css/  js/        # 样式与脚本（项目数据在 js/projects.js）
├── blog/            # WindyBlog 内容
├── xe/              # Xe笑传之澄迟办 内容
└── Archive/         # windyblog / Xe-hero-exploits 原始归档
```

## 部署（Cloudflare Pages）

1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**
2. 选择本仓库
3. 构建命令留空，输出目录填 `/`
4. 部署完成，访问 `<项目名>.pages.dev`

## 本地预览

```bash
python -m http.server 8080
# 或
npx serve .
```

## 维护

- 项目卡片：编辑 `js/projects.js` 的 `repos` 数组
- 新文章：在 `blog/posts/` 或 `xe/posts/` 加 HTML，并在对应 `index.html` 登记

---

© WindyStudio · 风中工作室 · With 🍃 love and code