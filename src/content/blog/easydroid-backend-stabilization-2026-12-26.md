---
title: "「什么都没改，怎么又崩了？」——EasyDroid 后端大修手记"
date: 2026-12-26
description: "12 月 26 日，EasyDroid 一天之内定位并修复了两个互不相干的崩溃：一个藏在 glyph atlas 的越界读里，一个在 AOSP 12 r34 缺失的 12L 补丁里。顺带把窗口缩放、多分辨率、低内存和 Cuttlefish 迁移的账算清楚。"
tags: ["Android", "crosvm", "AOSP", "EasyDroid", "SystemUI", "图形", "调试"]
category: blog
---

> 12 月 25 日那篇[长文](/blog/easydroid-crosvm-android12-journey/)结尾，我们还在追 guest `RenderThread` 的随机 `SEGV_ACCERR`，并把嫌疑指向 ASG ring 的页边界。12 月 26 日，答案来了：**它不是 ASG ring**。同一天，另一个被掩盖的 Java 崩溃也浮出水面，窗口缩放、多分辨率、低内存和 Cuttlefish 迁移各推进了一截。这篇不按时间记流水账，按“案子”讲。

## 一、两具尸体，别急着并案

上午把 host 侧的崩溃按住之后（呈现路径改走 `EASYDROID_POST_MODE=blit`，配合 Y-flip 的 DLL；F 组 host 崩 0/6），桌面总算能看见了。可接下来的日志里同时躺着两种死法：

- **native**：`Fatal signal 11`，`SEGV_ACCERR`，`#00 memmove`，`#01` 落在 `/dev/dri/renderD128` 的映射里，进程是 `settings` 或 `systemui` 的 `RenderThread`；
- **Java**：`FATAL EXCEPTION: AsyncTask #4`，`Can't create handler inside thread ... that has not called Looper.prepare()`，栈顶是 `AssistManager.<init>`。

它们看着都像“图形栈还没稳”，其实是两个互不相干的 bug。最容易让人并案的是 16:14 那次：先有 SystemUI 的 native SEGV，重启后 3.5 秒又爆出 Java FATAL。但如果只盯着“SystemUI 又崩了”，就会把它当成 SEGV 的余震。当天下午 `vp-1280x720` 和 `asgfix-1280` 两轮里，**没有前置 SEGV**，SystemUI 照样 FATAL。所以第一条纪律：tombstone 和 Java 栈分开归档，分开治。

## 二、`/dev/dri/renderD128` 上的“代码”，其实是个指针

先看 native 这具。四份 tombstone 的签名像是同一个人写的：

| 进程（tid=RenderThread） | `rdx` | 高度 = `rdx`/512 | 越界字节 | `#01 pc` |
| --- | --- | --- | --- | --- |
| settings | 0x3000 | 24 | 52 | 0x4306b |
| settings | 0x3400 | 26 | 320 | 0xc3067 |
| settings | 0x3a00 | 29 | 140 | 0x83067 |
| systemui | 0x3c00 | 30 | 360 | 0xc3067 |

`#00` 是 libc 的 `memmove`；`#01` 的地址看起来落在 `/dev/dri/renderD128` 的映射里，于是前一天我们很自然地怀疑：ASG ring？可 ASG ring 的存储是 0x3000，而这里 `rdx` 在 0x3000 到 0x3c00 之间变化——不对。

破绽在 `#01` 的来历。`memmove` 入口第一条是 `push rbx`，崩溃时 `[rsp]` 里压着的是保存下来的 `rbx`，恰好等于**目的指针**（ASG 写缓冲里那个包）。debuggerd 把栈上这个值当成返回地址、再减 1，于是“返回地址”落进了 ASG 映射：比如 `dst − ASG base − 1 = 0x4306b`。所以那不是代码，是一个数据指针。

真正的返回地址在 `[rsp+8]`。F4 那份是 `0x70338968682c`，减掉 `libGLESv2_enc.so` 的加载基址，正好是 ELF 偏移 `0x6a82c`——`0x6a827 call memcpy@plt` 的下一条指令。这个函数在 `0x6a77a` 写 `opcode 0x86e`，也就是 2158、`OP_glTexSubImage2D`；栈上的参数依次是 `width=28`、`height=24`、`format=0x1903`（`GL_RED`）、`type=0x1401`（`GL_UNSIGNED_BYTE`）、`pixels=…`。**调用点是 `glTexSubImage2D_enc`，不是 ASG。**

### 512 个字节一行，只保证最后一行有 28 个字节

往上一层：hwui/Skia 用 `glPixelStorei(GL_UNPACK_ROW_LENGTH, 512)` 上传一个 glyph atlas 里的子矩形，宽 28 像素。GL 只保证从 `pixels` 起能读到 `(height−1)×rowLength + width×bpp` 字节，最后一行只需要 28 字节；但 encoder 的 `pixelDataSize()` 按整行 pitch 算：`512 × height`。于是 `height=24` 时得到 `512×24 = 12288 = 0x3000`，与 `rdx` 分毫不差；其余三例的 `512×26 / 29 / 30` 也分别对上 0x3400 / 0x3a00 / 0x3c00。

以前我们把 `gl2_enc.cpp` 的 `glTexSubImage2D_enc` 改成“整包一条 type1”：`stream->alloc(totalSize)` 后一把 `memcpy(ptr, pixels, __size_pixels)`。当子矩形贴着 512×256 atlas 的底边（`yoffset + height = 256`）时，这一把拷贝会多读 `xoffset` 个字节——四例分别是 52、320、140、360，全部小于 512。`fault` 页正好是 0x20000 字节 scudo secondary 分配后面的 `PROT_NONE` guard page，于是 `SEGV_ACCERR`。`base = fault − 0x20000`、`src − base = yoffset×512 + xoffset` 四例全中。**这是 Skia/hwui 上传字形图集的典型形态，跟 ASG ring 的分配、type1/type3 解析、host reply 都没有关系。**

这也解释了为什么 13:33 给 `ring_stream` 加完校验（`gfxstream` e1e4cef，DLL `E19A512A…`）之后，13:40 的 F4 轮照崩：崩溃时数据还没进 ring，host 根本还没被调用。加固本身保留，但它不是这个 bug 的解。

### 修法

修法不复杂，但要一行一行来：用 `getUnpackingOffsets2D` 拿到 `bpp`、`startOffset`、`pixelRowSize`、`totalRowSize`、`skipRows`，逐行只 `memcpy(width×bpp)`，行尾 padding 填 0；紧凑布局仍走原来的整段拷贝；顺带把校验和的 `addBuffer` 从读源缓冲改成读新写的目的缓冲。只重编 `libGLESv2_enc.so`：566,960 → 567,696 字节，build-id `7f48b1ea…` → `0175d581…`，sha256 `ede495db…` → `c6afc955…`。打进 `vendor.img`（`31E098AA…`）之后，`asgfix-1280` 空载跑满 600 秒，期间用户还点开了 Settings 和 Android 12 彩蛋页：**Fatal signal 11 = 0、SEGV_ACCERR = 0、memmove = 0**。

一处没修：同文件的 `glTexImage2D_enc` 还留着同款整段 `memcpy`，目前没有发病证据，下一刀可以套同一个 helper。

## 三、Handler 的“一分钟后”：不是定时器，是导航栏没开

Java 这具是另一个故事。`StatusBar.startActivityDismissingKeyguard()` 构造了一个 Runnable，`executeRunnableDismissingKeyguard()` 用 `AsyncTask.execute()` 把它丢到没有 Looper 的线程；Runnable 第一行 `mAssistManagerLazy.get().hideAssist()` 是进程里**首次**构造 `AssistManager`，而它的构造函数里 `new AssistDisclosure(context, new Handler())` 要求当前线程有 Looper——于是 `RuntimeException`，SystemUI 被 kill。

根子在 AOSP 版本：`android-12.0.0_r34` 还没有 12L 的 `c1858ca`（《Change AssistManger to use dagger's @Main Handler》，Bug 206105669）。上游把它改成注入 `@Main Handler uiHandler`，再传给 `AssistDisclosure`。我们照上游改了 `AssistManager`；另外在 lambda 里加了一层保险——不在主线程时 `mHandler.post(() -> mAssistManagerLazy.get().hideAssist())`，让首次构造一定发生在主线程（12.0 还留着 12L 已删的 `mOrbController`）。验证版 APK 里再加一条 `Log.w("SysUIJavaFix", … new Throwable("caller"))`，用来抓触发者。

最容易被误读的是它的时间：“到桌面 1–2 分钟后必现”，像个定时器。实际是本镜像的 framework-res 里 `config_showNavigationBar=false`：没有导航栏，`NavigationBarController.createNavigationBar()` 直接返回，AOSP 12 开机唯一会在主线程预热 `AssistManager` 的 `NavigationBar.addNavigationBar()` 不执行，`AssistManager` 就一直是个未实例化的 Dagger Lazy。直到**第一次由 SystemUI 代发 Activity 的用户操作**——长按 QS 磁贴、通知栏空态的“管理通知”、音量面板的齿轮——才第一次走到这个 lambda。

新日志给了实锤：18:30:29 起的一轮里出现 **5 次** `SysUIJavaFix: startActivityDismissingKeyguard`，调用栈来自 `StatusBar.lambda$postStartActivityDismissingKeyguard$29(StatusBar.java:3378)` ← `Handler.handleCallback`（主线程），第一个 Intent 是 `android.settings.panel.action.INTERNET_CONNECTIVITY`——Quick Settings 的 Internet 面板被点开了。它当然不是定时器，是人的手指。

新的 `SystemUI.apk`（`65F513AA…`，17,562,173 字节）进 `system_ext.img`（`A92AA6CB…`），`sysui-1280` 空载轮里 5 次真实触发：**FATAL EXCEPTION 0、Fatal signal 11 0**，SystemUI 的 pid 2374 一直活到日志结束（18:34:36，约 6 分钟）。这轮 harness 在 18:33 传输中断、没写 summary，上面这些是从 `serial-hvc1.log` 手工核出来的；所以结论是“首次上机通过”，还欠 1–2 轮 1280/1600 复验。补丁也收进了 windydroid 的 `patches/`（`027ac7a`）。

## 四、缩放：一根从来没人发的消息

两个崩溃之外，这一天还补了别的“看起来能用、其实从未执行”。最典型的是窗口缩放。

前一天做的 letterbox projection 和 pointer transform，只在窗口初始化时算了一次。Surface 刚建时窗口还是 1×1、client 0×0，投影框是 0×0；gfxstream 的 EasyDroid fallback 用 framebuffer 的 1280×720 顶上，随后窗口管理器再把 client 调到 1280×720——**恰好一致**，所以初始画面看着是对的。一旦拖边、最大化、Snap 或还原，作为 `WS_CHILD` 的子窗口几何就不再跟着动。

根因 grep 一下就清楚：`WM_USER_HOST_VIEWPORT_CHANGE_INTERNAL` 在整个源码树里只有定义、解码和分支，**没有任何 `post_message` 的发送者**；`on_host_viewport_change` 是死代码，`update_host_viewport_size` 也只在 `Surface::new` 里被调过一次。补上的闭环很短：

```
WM_SIZE（非最小化）
  → get_client_rect
  → update_host_viewport_size
      → update_host_guest_transforms
      → gfxstream_backend_setup_window
          → moveSubWindow → PostCmd::Viewport → 重贴最后一帧
      → 更新鼠标 host→guest transform
```

这就是 crosvm `1075a73` 的核心一刀，外加 3 个单测（`gpu_display` 20 passed）。

上机后的截图很直观（`vp-1280x720` 空载轮，新 exe `EED1410D…`）：1600×1000 外框 → client 1584×961 → `wx=0 wy=35 ww=1584 wh=891`，上下各 35px 黑边；1000×800 → client 984×761 → `wy=103`、高 554，黑边 103/104；最小化跳过，还原回 1280×720 时变成 `wx=26`、`ww=1211` 的左右 pillarbox。`setupSubWindow enter` 在启动时从旧 exe 的 1 行变成 2 行，resize 各多一行，整轮共 6 行。**1600×1000 和 1000×800 都是居中黑边、16:9 不拉伸。**

![1600×1000 窗口：上下各 35px 黑边，画面居中不拉伸](/images/blog/easydroid-viewport-1600x1000.webp)

![1000×800 窗口：client 984×761，内容区 984×554，上下黑边 103/104](/images/blog/easydroid-viewport-1000x800.webp)

还没做的是真·全屏（`BorderlessFullScreen` 仍被 `window_manager` 忽略），以及高 DPI 下的清晰度：进程是 DPI-unaware，>100% 时整窗位图拉伸会糊——这次只保证了画面和指针坐标一致。

## 五、多分辨率：数值先对上，密度还没生效

多分辨率的坑更像对账，由 `ff0addd` 收掉一部分：

- `Resolution::validate` 与 `Resolution::clamped` 共用一组常量（320..3840 × 320..2160、dpi 120..640），`--gpu`、`multi-touch`、cmdline 三处消费者用同一个 clamp 结果。之前 validate 的最小高度是 320，clamp 却是 240，还没有上限。
- host 开始多发一个 `androidboot.easydisplaydpi=<dpi>`。但 **dpi 目前仍然不改 UI 密度**：HWC 只把 `xdpi/ydpi` 写进模式元数据，SurfaceFlinger 的逻辑密度看的是 `qemu.sf.lcd_density`，没有则回退 `ro.sf.lcd_density=320`。vendor 的 early-init 还没有 `setprop qemu.sf.lcd_density ${ro.boot.easydisplaydpi}`，所以现行镜像不会消费这个参数。
- guest 的 HWC 把刷新率硬编码成 **160Hz**，`hwservicemanager.external.displays` 的第 5 个整数被忽略，host 的 `refresh-rate=60` 到不了它那里；160Hz 的 VSYNC 让合成白跑 2.67 倍。
- 实测里 1600×900 到过 Lawnchair focus，1024×576 的 `GC:createDisplay id=0 1024x576 dpi=160/160 rate=160` 也对，但后者还没在空载下到过桌面；而且已有实测 cmdline 全被 harness 写死成 160 dpi，`dpi≠160` 的路径从未上过 VM。

## 六、2048 MiB：没有 OOM，也没有定论

低内存这一节的结论是：**“2048 不稳”没有证据表明是内存不够。** 12 月 25 日唯一完整到 Launcher 的 2048 样本（硬件 Vulkan 路线）里，home 时 balloon stats 是 `available 1262 MiB / total 1968 MiB`、`disk_caches 433 MiB`、`swap_in=swap_out=0`；整份日志里 `Out of memory`、`oom-kill`、`lowmemorykiller: Kill`、`page allocation failure` 都是 0。同轮却有 9 次 `Fatal signal 11`，和 4096 参考跑的 11 次是同一批签名——旧的“不稳”其实是 Vulkan 路线的 SEGV 账。

但也不能宣布 2048 稳定：当前默认（host ANGLE + blit）下它还没有样本，默认仍是 3072。`64fc5ad` 加的是一个 opt-in 的 `EASYDROID_CROSVM_INIT_MEM_MB`：设了就多传 `--init-mem`，开机时让 balloon 预先充气（上限 − init-mem），guest 眼里是 2048，够用时 host 不必驻留那么多页，不够时 guest 可以再 deflate 回 `-m` 上限。WHPX 的 balloon 是真能还内存的（`WHvUnmapGpaRange` + `OfferVirtualMemory`）；此前 `balloon_actual` 一直是 0，说明还没人去 inflate 它。这条路径**未上机，默认不传**。

至于 zram：别开。5.10 guest 上一开 swap 就 `Kernel panic ... RIP: do_swap_page`，`swapon_all` 早已删掉；`fstab.ranchu` 里那行 swap 还在，只是没人调用它。

## 七、goldfish → Cuttlefish：只走完阶段 1

设备树那边是另一场长跑。`windydroid` 的 `feat/cuttlefish-rebase`（worktree `D:\windydroid-cf`，`c18eaa1`）把产品继承从 `sdk_phone64_x86_64.mk` 换成 `aosp_cf.mk`，BoardConfig 换成 `vsoc_x86_64/BoardConfig.mk`；删掉 goldfish 那套 allocator/mapper/ro.hardware 拼装，但**保留** goldfish-opengl 的改写——cuttlefish 的 `device.mk` 也把它加进 `PRODUCT_SOONG_NAMESPACES`，`hwcomposer.ranchu` 还得靠它。换基之后是另一套世界：u-boot 当 BIOS、boot header v4、vendor_boot、AVB=true、userdata 从 550 MiB 变 6 GiB、super 从 4 GiB 变 7 GiB，再加 composite 盘、vsock 和 bootconfig。

完整的面还没铺开：只在一个临时设备目录里把产品名改成 `easydroid_cfstage1_x86_64` 做了次 **dry lunch**（`LUNCH=0`）。结果是 x86_64 + x86、boot header 4、`BOARD_AVB_ENABLE=true`、super `7516192768`、userdata `6442450944`、u-boot.rom 生效，`PRODUCT_PACKAGES` 883 个 = aosp_cf 的 881 + Lawnchair + 权限 xml。**没有整编、没有镜像、没有上机，main 也没有合并。**

顺带戳破一个旧泡泡：`PRODUCT_PACKAGES := $(filter-out …)` 对继承来的包**完全无效**。AOSP 12 的 `inherit-product` 只是往变量里塞 `@inherit:` 占位符，真正展开要等所有产品 makefile 读完；`filter-out` 当时只能看见本文件里的字面量。所以 `Browser2`、`Calendar`、`Launcher3QuickStep` 这些其实一直都在，旧产品也一样——“精简”从来没有真的发生。修法（Soong `overrides`、改父产品 makefile、或给 build/make 加 `PRODUCT_PACKAGES_REMOVE`）这次都没做。

阶段 2 的硬骨头在 Windows 启动器：它现在还是 goldfish 布局（`-b` 裸分区、`-p` cmdline、`kernel-ranchu`），要适配 u-boot、composite 盘、AVB/vbmeta、vsock 和 bootconfig，换基后的镜像才谈得上开机。

## 八、还没结的账

- **声音**：5.10.43 guest 内核没有 `CONFIG_SND_VIRTIO`；从 6.1 回移能编过，但新内核启动很慢，已回档。Windows 上不要传 `--virtio-snd`。下一步：回移驱动 / 优化 6.1 启动 / 换通路。
- **存储**：crosvm 路径的 userdata 就是那个 550 MiB 的热模板 `userdata.img`，`StorageConfig.userdata_size_mb` 只在 QEMU 路径用，crosvm 启动不会 resize。正在做：前后端可设 userdata 大小，启动前 `resize2fs` 或新建 ext4（注意里面已有状态）。
- **内存设置**：前端 stepper 能到 16384，后端 `crosvm_memory_mb()` 却 clamp 在 1024..4096，超 4096 会被静默压回去；上限和文案要统一，这是正在进行的工作。
- **新前端**、`glTexImage2D_enc` 的 follow-up、真全屏 / 高 DPI、以及上面提到的复验，都还在路上。

| 项 | 12 月 26 日结束时 |
| --- | --- |
| RenderThread SEGV | 根因已证、已修；600s 一轮 S11=0，待多轮复验 |
| SystemUI Java FATAL | 已修；5 次触发 0 FATAL，待 1–2 轮复验 |
| 窗口 resize | 闭环已补，截图验证通过 |
| 多分辨率 | clamp 统一；dpi 未生效、160Hz 硬编码、1024×576 空载待验 |
| 2048 MiB | 无 OOM 证据；默认仍 3072；`--init-mem` 未上机 |
| Cuttlefish | 阶段 1 dry lunch 通过；未整编、未上机、main 未合并 |
| 声音 / 存储 / 内存设置 / 新前端 | 正在进行 |

## 九、证据比共识重要

回头看，这一天修好的东西没有一样是“新增功能”：一行 `memcpy` 多读了 52–360 个字节，一个 `Handler` 在错误的线程里 `new` 了出来，一条 window message 从来没人发。它们都长得像“系统界面又崩了”，但真正让人找到它们的，是 tombstone 里的寄存器、反汇编里的 `0x86e`、`serial-hvc1.log` 里的 `SysUIJavaFix` 行、以及 sha256 和 commit。

这一天也是多智能体协作的一天：ring、SystemUI Java、缩放、低内存、多分辨率、设备树分别由不同的 agent 在跑。分工的价值不只是快，而是每条线都得把结论钉在可复查的证据上。最危险的也不是哪个 agent 犯错，而是大家共享一个没被验证的假设——“都是 ASG ring”“Java 崩溃是 SEGV 的余震”。把假设写成一句能被 grep、反汇编或一行日志推翻的话，才是协作真正的接口。

下一记，希望是“声音有了，1024×576 到桌面了”。

---

*EasyDroid 是宿主侧（Windows 桌面模拟器），WindyDroid 是系统侧（AOSP 设备树与镜像）。本文只写当天证据支持的部分；仍在验证的均已标注。*
