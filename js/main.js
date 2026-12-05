/* ============================================================
   WindyStudio · WindyWebsite 全局脚本
   主题切换（浅色默认 / 深色） · 滚动显现 · 页脚年份 · 导航高亮
   ============================================================ */

(function () {
  "use strict";

  /* ---------- 主题切换 ---------- */
  var THEME_KEY = "ws-theme";
  function applyTheme(theme) {
    var root = document.documentElement;
    root.setAttribute("data-theme", theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* ignore */ }
    // 同步所有切换按钮图标：浅色时显示月亮（点击去深色），深色时显示太阳
    document.querySelectorAll(".theme-toggle i").forEach(function (icon) {
      icon.className = theme === "dark" ? "fa-solid fa-sun" : "fa-solid fa-moon";
    });
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) { /* ignore */ }
    var theme = saved === "dark" ? "dark" : "light"; // 默认浅色
    applyTheme(theme);
    document.querySelectorAll(".theme-toggle").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        applyTheme(next);
      });
    });
  }

  /* ---------- 导航滚动高亮 ---------- */
  function highlightNav() {
    var links = Array.prototype.slice.call(document.querySelectorAll('.ws-nav .nav-link[href^="#"]'));
    if (!links.length || !("IntersectionObserver" in window)) return;
    var sections = links.map(function (a) {
      return document.querySelector(a.getAttribute("href"));
    }).filter(Boolean);
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        links.forEach(function (a) {
          a.classList.toggle("active", a.getAttribute("href") === "#" + entry.target.id);
        });
      });
    }, { rootMargin: "-40% 0px -55% 0px" });
    sections.forEach(function (s) { io.observe(s); });
  }

  /* ---------- 滚动显现 ---------- */
  function initReveal() {
    var revealEls = document.querySelectorAll(".reveal");
    if (!revealEls.length) return;
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.1, rootMargin: "0px 0px -30px" });
      revealEls.forEach(function (el) { io.observe(el); });
    } else {
      revealEls.forEach(function (el) { el.classList.add("in"); });
    }
  }

  /* ---------- 页脚年份 ---------- */
  document.querySelectorAll("[data-year]").forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });

  initTheme();
  highlightNav();
  initReveal();
})();