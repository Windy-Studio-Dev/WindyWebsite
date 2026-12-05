/* ============================================================
   WindyStudio 项目数据 —— 来自 GitHub 真实仓库信息
   使用方式：页面引入本文件后调用 window.WindyProjects.render()
   图标使用 Font Awesome 6（本地自托管）
   ============================================================ */

window.WindyProjects = (function () {
  "use strict";

  var repos = [
    {
      name: "EasyDroid",
      full: "WindyStudio/EasyDroid",
      desc: "An open-source Android emulator，开源安卓模拟器，基于 QEMU / Rust / Tauri。",
      lang: "Rust",
      license: "Other",
      stars: 1,
      topics: ["android-emulator", "qemu", "rust", "tauri", "whpx", "cross-platform", "lineageos", "angle", "windows", "android"],
      homepage: "https://github.com/Windy-Xiaofei/EasyDroid",
      updated: "2026-12-05"
    },
    {
      name: "WindyAOSP",
      full: "WindyStudio/WindyAOSP",
      desc: "An experimental AOSP-based Android OS project for EasyDroid, with real-device support planned. 实验性 AOSP 安卓系统项目。",
      lang: "AOSP",
      license: "—",
      stars: 0,
      topics: ["aosp", "android"],
      homepage: "https://github.com/Windy-Xiaofei/WindyAOSP",
      updated: "2026-12-05"
    },
    {
      name: "GIONEE-Phoenix",
      full: "WindyStudio/GIONEE-Phoenix",
      desc: "Phoenix · 让金立（GIONEE MT6735）手机运行 LineageOS —— 凤凰计划。",
      lang: "Makefile",
      license: "MIT",
      stars: 1,
      topics: ["android", "aosp", "arm64", "custom-rom", "gionee", "lineageos", "mediatek", "mt6735", "phoenix", "twrp"],
      homepage: "https://github.com/Windy-Xiaofei/GIONEE-Phoenix",
      updated: "2026-11-28"
    },
    {
      name: "GIONEE-GN3002-Mainline",
      full: "WindyStudio/GIONEE-GN3002-Mainline",
      desc: "lk2nd for GIONEE-GN3002 —— 金立 GN3002 主线上游引导加载程序移植。",
      lang: "Shell",
      license: "BSD-3-Clause",
      stars: 0,
      topics: ["gionee", "lk2nd", "mainline", "linux", "bootloader"],
      homepage: "https://github.com/Windy-Xiaofei/GIONEE-GN3002-Mainline",
      updated: "2026-11-14"
    },
    {
      name: "readboy-g35s-lk2nd",
      full: "WindyStudio/readboy-g35s-lk2nd",
      desc: "lk2nd for readboy-g35s —— 读书郎 G35S 主线上游引导加载程序移植。",
      lang: "Python",
      license: "Other",
      stars: 0,
      topics: ["readboy", "lk2nd", "mainline"],
      homepage: "https://github.com/Windy-Xiaofei/readboy-g35s-lk2nd",
      updated: "2026-11-14"
    },
    {
      name: "ShittimCraft",
      full: "WindyStudio/ShittimCraft",
      desc: "BepInEx IL2CPP Unity 游戏模组项目（Minecraft / Blue Archive 相关）。",
      lang: "C#",
      license: "MIT",
      stars: 0,
      topics: ["bepinex", "il2cpp", "unity", "minecraft", "csharp", "game-modding"],
      homepage: "https://github.com/Windy-Xiaofei/ShittimCraft",
      updated: "2026-11-09"
    }
  ];

  /* 语言 → 配色（GitHub 语言色） */
  var langColors = {
    Rust: "#dea584",
    AOSP: "#6cc644",
    Makefile: "#427819",
    Shell: "#89e051",
    Python: "#3572A5",
    "C#": "#178600",
    Swift: "#F05138",
    JavaScript: "#f1e05a",
    CSS: "#563d7c",
    HTML: "#e34c26"
  };

  /* 项目 → Font Awesome 图标 */
  var icons = {
    EasyDroid: "fa-solid fa-robot",
    WindyAOSP: "fa-brands fa-android",
    "GIONEE-Phoenix": "fa-solid fa-fire",
    "GIONEE-GN3002-Mainline": "fa-solid fa-microchip",
    "readboy-g35s-lk2nd": "fa-solid fa-gears",
    ShittimCraft: "fa-solid fa-gamepad",
    default: "fa-solid fa-box"
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function render(containerId) {
    var host = document.getElementById(containerId);
    if (!host) return;
    var html = "";
    repos.forEach(function (r) {
      var color = langColors[r.lang] || "#8b949e";
      var icon = icons[r.name] || icons.default;
      var topics = (r.topics || []).slice(0, 3).map(function (t) {
        return '<span class="ws-chip">' + esc(t) + "</span>";
      }).join("");
      html +=
        '<a class="ws-card reveal" href="' + esc(r.homepage) + '" target="_blank" rel="noopener noreferrer">' +
        '<div class="card-top">' +
        '<h3><i class="' + icon + '"></i>' + esc(r.name) + "</h3>" +
        '<span class="stars"><i class="fa-solid fa-star"></i>' + r.stars + "</span>" +
        "</div>" +
        '<p class="card-desc">' + esc(r.desc) + "</p>" +
        '<div class="card-metas">' +
        '<span class="ws-chip lang"><span class="dot" style="background:' + color + '"></span>' + esc(r.lang || "—") + "</span>" +
        '<span class="ws-chip">' + esc(r.license) + "</span>" +
        topics +
        "</div>" +
        '<div class="card-links">' +
        '<span><i class="fa-brands fa-github"></i> GitHub</span>' +
        '<span>·</span>' +
        "<span>" + esc(r.updated) + "</span>" +
        "</div>" +
        "</a>";
    });
    host.innerHTML = html;
  }

  return { render: render, repos: repos, esc: esc };
})();