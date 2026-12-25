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

// 时间线（关于页）
export const timeline = [
  { date: "2025-07", title: "WindyStudio（龙卷风工作室）成立", desc: "Tiny ideas, Big winds. —— 一个小而有趣的开源整活工作室。" },
  { date: "2025-08", title: "WindyBlog 上线", desc: "记录服务器信息与日常，小站从 dpdns 域名起步。" },
  { date: "2025-08", title: "Xe笑传之澄迟办 开坑", desc: "记录乐子 Xe 腐竹的英雄事迹，全部都非常乐子。" },
  { date: "2025-11", title: "GIONEE Phoenix 计划", desc: "让金立 MT6735 老机器运行 LineageOS，凤凰涅槃。" },
  { date: "2026-12", title: "今天", desc: "官网重构，基于 Astro + Markdown，继续整活。" },
];