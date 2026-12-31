// WindyStudio 项目数据（来自真实 GitHub 仓库信息）
// 图标使用 lucide 名称（见下方 icons 映射，均取自已安装的开源图标库）

export interface Project {
  name: string;
  full: string;
  desc: string;
  lang: string;
  license: string;
  stars: number;
  topics: string[];
  homepage: string;
  updated: string;
  icon: string; // lucide icon name
  logo?: string; // 项目自身 logo 图片路径（可选）
}

export const projects: Project[] = [
  {
    name: "EasyDroid",
    full: "WindyStudio/EasyDroid",
    desc: "An open-source Android emulator，开源安卓模拟器，基于 QEMU / Rust / Tauri。",
    lang: "Rust",
    license: "Other",
    stars: 1,
    topics: ["android-emulator", "qemu", "rust", "tauri", "whpx", "cross-platform", "lineageos", "angle", "windows", "android"],
    homepage: "https://github.com/Windy-Studio-Dev/EasyDroid",
    updated: "2026-12-05",
    icon: "bot",
    logo: "/images/projects/easydroid.png",
  },
  {
    name: "xiaofei-tts",
    full: "WindyStudio/xiaofei-tts",
    desc: "用 GPT-SoVITS + RVC 训练中英混杂音色与变声器（Girl / Boy 双音色），Mac 训练、Windows 推理。",
    lang: "Python",
    license: "MIT / CC BY-NC 4.0",
    stars: 0,
    topics: ["tts", "gpt-sovits", "rvc", "speech-synthesis", "python"],
    homepage: "https://github.com/Windy-Studio-Dev/xiaofei-tts",
    updated: "2026-12-25",
    icon: "audio-lines",
    logo: "/images/projects/xiaofei-tts.png",
  },
  {
    name: "WindyDroid",
    full: "WindyStudio/WindyDroid",
    desc: "An experimental AOSP-based Android OS project for EasyDroid, with real-device support planned. 实验性 AOSP 安卓系统项目。",
    lang: "Makefile",
    license: "Apache-2.0",
    stars: 0,
    topics: ["aosp", "android"],
    homepage: "https://github.com/Windy-Studio-Dev/WindyDroid",
    updated: "2026-12-12",
    icon: "smartphone",
    logo: "/images/projects/windydroid.png",
  },
  {
    name: "GIONEE-Phoenix",
    full: "WindyStudio/GIONEE-Phoenix",
    desc: "Phoenix · 让金立（GIONEE MT6735）手机运行 LineageOS —— 凤凰计划。",
    lang: "Makefile",
    license: "MIT",
    stars: 1,
    topics: ["android", "aosp", "arm64", "custom-rom", "gionee", "lineageos", "mediatek", "mt6735", "phoenix", "twrp"],
    homepage: "https://github.com/Windy-Studio-Dev/GIONEE-Phoenix",
    updated: "2026-11-28",
    icon: "flame",
    logo: "/images/projects/gionee-phoenix.png",
  },
  {
    name: "GIONEE-GN3002-Mainline",
    full: "WindyStudio/GIONEE-GN3002-Mainline",
    desc: "lk2nd for GIONEE-GN3002 —— 金立 GN3002 主线上游引导加载程序移植。",
    lang: "Shell",
    license: "BSD-3-Clause",
    stars: 0,
    topics: ["gionee", "lk2nd", "mainline", "linux", "bootloader"],
    homepage: "https://github.com/Windy-Studio-Dev/GIONEE-GN3002-Mainline",
    updated: "2026-11-14",
    icon: "cpu",
    logo: "/images/projects/gionee-gn3002.png",
  },
  {
    name: "readboy-g35s-lk2nd",
    full: "WindyStudio/readboy-g35s-lk2nd",
    desc: "lk2nd for readboy-g35s —— 读书郎 G35S 主线上游引导加载程序移植。",
    lang: "Python",
    license: "Other",
    stars: 0,
    topics: ["readboy", "lk2nd", "mainline"],
    homepage: "https://github.com/Windy-Studio-Dev/readboy-g35s-lk2nd",
    updated: "2026-11-14",
    icon: "settings",
    logo: "/images/projects/readboy-g35s.png",
  },
  {
    name: "ShittimCraft",
    full: "WindyStudio/ShittimCraft",
    desc: "BepInEx IL2CPP Unity 游戏模组项目（Minecraft / Blue Archive 相关）。",
    lang: "C#",
    license: "MIT",
    stars: 0,
    topics: ["bepinex", "il2cpp", "unity", "minecraft", "csharp", "game-modding"],
    homepage: "https://github.com/Windy-Studio-Dev/ShittimCraft",
    updated: "2026-11-09",
    icon: "gamepad-2",
    logo: "/images/projects/shittimcraft.png",
  },
];

// GitHub 语言配色
export const langColors: Record<string, string> = {
  Rust: "#dea584",
  AOSP: "#6cc644",
  Makefile: "#427819",
  Shell: "#89e051",
  Python: "#3572A5",
  "C#": "#178600",
  JavaScript: "#f1e05a",
  TypeScript: "#3178c6",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Markdown: "#083fa1",
};

// 时间线（关于页）—— 日期依据 GitHub 仓库 / 组织的实际创建时间
export const timeline = [
  { date: "2023", title: "龙卷风工作室 · 雏形", desc: "工作室其实 2023 年就已经存在，只是当时还没有正式成立。", icon: "wind" },
  { date: "2025-08", title: "Xe笑传之澄迟办 开坑", desc: "记录乐子 Xe 腐竹的英雄事迹，全部都非常乐子。", icon: "laugh" },
  { date: "2025-08", title: "WindyBlog 上线", desc: "记录日常与折腾笔记，小站从 dpdns 域名起步。", icon: "book-open" },
  { date: "2026-11", title: "ShittimCraft 开坑", desc: "Minecraft 搬进蔚蓝档案：BepInEx / IL2CPP 客户端模组。", icon: "gamepad-2" },
  { date: "2026-11", title: "GIONEE-Phoenix 计划", desc: "让金立 MT6735 老机器运行 LineageOS，凤凰涅槃。", icon: "flame" },
  { date: "2026-11", title: "EasyDroid 开源安卓模拟器", desc: "基于 crosvm / WHPX 的 Windows Android 模拟器。", icon: "bot" },
  { date: "2026-12", title: "Windy-Studio-Dev 组织正式成立", desc: "工作室的 GitHub 组织正式建立，项目统一托管。", icon: "github" },
  { date: "2026-12", title: "WindyDroid 与 xiaofei-tts", desc: "实验性 AOSP 系统与自己的 TTS 音色模型上线。", icon: "smartphone" },
  { date: "2026-12", title: "官网重构 · Material Design 3", desc: "用 Astro + Markdown 重做官网，接入 Material 3 设计系统。", icon: "rocket" },
  { date: "2026-12", title: "Dopllon 开源游戏启动器", desc: "新的开源游戏启动器项目开始开发（Dart / LGPL-3.0）。", icon: "box" },
];