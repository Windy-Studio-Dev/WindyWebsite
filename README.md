# 🍃 WindyWebsite

**WindyStudio（龙卷风工作室）** 官网 —— 纯静态站点，托管于 Cloudflare Pages。

## 结构

```
├── index.html       # 主页（项目 / 博客入口 / 关于）
├── 404.html         # 404 页
├── _headers         # Cloudflare Pages 安全响应头
├── assets/
│   ├── icon.png     # 站点图标（同时是组织 Logo）
│   ├── wallpaper.png
│   └── vendor/      # 本地自托管框架（零 CDN 依赖）
│       ├── bootstrap/   # Bootstrap 5.3（css + js）
│       └── fontawesome/ # Font Awesome 6.7（css + webfonts）
├── css/style.css    # 自定义主题（浅色默认 / 深色切换，CSS 变量驱动）
├── js/
│   ├── main.js      # 主题切换 / 滚动显现 / 年份 / 导航高亮
│   └── projects.js  # 项目卡片数据（GitHub 仓库信息）
├── blog/            # WindyBlog 内容
├── xe/              # Xe笑传之澄迟办 内容
└── Archive/         # windyblog / Xe-hero-exploits 原始归档
```

## 部署（Cloudflare Pages 自动构建）

1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**
2. 授权 GitHub，选择仓库 **Windy-Xiaofei/WindyWebsite**
3. 构建设置：
   - **Build command（构建命令）**：留空
   - **Build output directory（输出目录）**：`/`
   - **Production branch**：`main`
4. 点 **Save and Deploy**。之后每次 `git push` 到 `main` 都会自动触发构建部署
5. 访问 `<项目名>.pages.dev`（本项目为 `windywebsite.pages.dev`，另绑有自定义域名 `windybbs.dpdns.org`）

> 站点是纯静态零构建（框架已本地打包进 `assets/vendor/`），所以构建命令留空、直接发布仓库根目录即可。

## 本地预览

```bash
python -m http.server 8080
# 或
npx serve .
```

## 维护

- 项目卡片：编辑 `js/projects.js` 的 `repos` 数组
- 新文章：在 `blog/posts/` 或 `xe/posts/` 加 HTML，并在对应 `index.html` 登记

## 许可

本仓库采用 **双许可**：

- **代码**（HTML / CSS / JS 等源码）→ [MIT](LICENSE)
- **内容**（博客文章、截图、归档等非代码素材）→ [CC BY-NC 4.0](LICENSE-CONTENT)

---

© WindyStudio · 龙卷风工作室 · With 🍃 love and code