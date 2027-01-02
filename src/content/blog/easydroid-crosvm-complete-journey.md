---
title: "EasyDroid × crosvm 完整排障史：从 no suitable EGLConfig 到 A17 真机 bring-up"
date: 2027-01-02
description: "整合 2026 年 12 月三篇 EasyDroid 手记并续记 2027 年 1 月 A17（Flounder / Cuttlefish）真机 bring-up：QEMU→crosvm→Cuttlefish、goldfish pipe、EGL/HWC2/VSYNC、72 小时黑屏、18 小时静默失败、自编 gfxstream、glyph atlas 与 SystemUI 两具尸体、窗口缩放、about:blank、鼠标钩子、host GL 并发崩溃，以及 A17 的 sparse 合盘与 MOVBE 代差。"
tags: ["Android", "crosvm", "AOSP", "EasyDroid", "Flounder", "gfxstream", "ANGLE", "图形", "调试"]
category: blog
---

> 本文是三篇 EasyDroid 排障手记的**完整整合版**，逐段保留原文的全部日志、寄存器、反汇编、哈希、提交号与结论，按一条连续时间线编排，并补记 2026-12-28 ～ 2027-01-02 的 A17（Android 17 / Baklava + Cuttlefish）真机 bring-up。
>
> 原三篇已归档至本仓库 `Archive/easydroid-crosvm-series/`：
> [《Android 12 on crosvm：从 no suitable EGLConfig 到真实画面的完整手记》](https://github.com/Windy-Studio-Dev/WindyWebsite/blob/main/Archive/easydroid-crosvm-series/easydroid-crosvm-android12-journey.md)（2026-12-25）、
> [《「什么都没改，怎么又崩了？」——EasyDroid 后端大修手记》](https://github.com/Windy-Studio-Dev/WindyWebsite/blob/main/Archive/easydroid-crosvm-series/easydroid-backend-stabilization-2026-12-26.md)（2026-12-26）、
> [《「窗口是 about:blank，鼠标被一个 true 吞了」——EasyDroid 12 月 27 日排障手记》](https://github.com/Windy-Studio-Dev/WindyWebsite/blob/main/Archive/easydroid-crosvm-series/easydroid-2026-12-27-white-screen-mouse-hook-keyboard.md)（2026-12-27）。
>
> 这是一份排障流水账，不是教程。每一段结论都来自真实日志和可复现的改动；被后续证据推翻的推测照实保留并标注，没做成的也照实写。
>
> **项目分工**：EasyDroid 是宿主侧 Windows 桌面模拟器（Tauri 2 + Rust + crosvm/WHPX），WindyDroid 是系统侧 AOSP 12 设备树与镜像，Flounder 是下一代 AOSP 17 + Cuttlefish `vsoc_x86_64` 设备树。几者通过 GitHub Releases 交换镜像。

---

> 这是一篇合并重写：把 2026-12-12《把 Android 12 塞进 crosvm》、12-13《黑屏七十二小时》、12-19《18 小时，从黑屏到「有窗口」》三篇按时间线整理成一篇完整记录。原文归档在本仓库 `Archive/easydroid-crosvm-series/`。
>
> 目标：在 **Windows + WHPX** 上用 **crosvm** 启动 Android 12（x86_64），GPU 走 **gfxstream**，窗口里显示真实画面。
>
> 这是一份排障流水账，不是教程。每一段结论都来自真实日志和可复现的改动；没做成的部分，也照实写。

## 一、QEMU → crosvm → Cuttlefish

说起来，这个项目原本是想用 QEMU 的。但 QEMU 实在过于远古，不适合我们想做的事，于是转到了 crosvm；后来又切到 Cuttlefish 的路线。为了把这条路走通，苦战了好久——下面就是这场苦战的现场记录。

## 二、起点：为什么不用 QEMU

EasyDroid 原本以 QEMU 为主力。QEMU 能跑这套 AOSP 镜像，是因为它完整实现了 **goldfish 设备**：`/dev/goldfish_pipe`、`goldfish_address_space`、以及配套的 `qemu-props`。

但 QEMU 在 Windows 上的维护成本高，而且我们希望换到 **crosvm**——它更轻、更安全，也是 Cuttlefish（Google 官方的云端 Android）的默认 VMM。

于是问题来了：**crosvm 没有 goldfish pipe。**

## 三、第一幕：no suitable EGLConfig found

第一次用 crosvm 启动，SurfaceFlinger 直接崩：

```
F RenderEngine: no suitable EGLConfig found, giving up
```

这个错误后来跟了我们几十轮。它表面上是「EGL 找不到合适的配置」，实际含义是：**EGL 初始化整个失败了**。

AOSP 的 `libEGL_emulation` 是给 QEMU 用的，它要通过 `pipe:opengles` 这条 goldfish 通道和宿主通信。crosvm 没实现这条通道，于是握手失败、EGL 失败、SurfaceFlinger 起不来。

## 四、第二幕：与 pipe 协议缠斗，每 15 秒卡一次

我们试过让它走 `virtio-gpu-pipe`（goldfish 里为 virtio-gpu 准备的变体）。它确实能「通」一部分——但握手经常返回垃圾数据：

```
W HostConnection: Unrecognized GLES max version string in extensions: pipe:opengles
```

host 返回的「扩展字符串」竟然是 guest 自己刚写进去的 `pipe:opengles`。这说明**读写时序竞态**：guest 写完立刻读，host 还没处理。

根因很快定位到内核：

```
E surfaceflinger: VirtioGpuPipeStream: DRM_IOCTL_VIRTGPU_WAIT failed with 16 (Device or resource busy)
```

crosvm 从不让这个 command buffer 进入 idle 状态，于是每次 `VIRTGPU_WAIT` 都要**死等内核 15 秒超时**，然后失败。更糟的是，这个等待不止一处：

1. `transferToHost` 的回绕处
2. `transferFromHost` 的**每次读响应**（也就是每帧！）
3. minigbm 的 flush 路径

三处都是 15 秒。表现就是系统每 15 秒卡一次，Watchdog 反复杀掉 SystemServer。

把三处全改成**有界轮询**（`VIRTGPU_WAIT_NOWAIT` + 1ms sleep 循环，带超时）后，EBUSY 从 35 次降到 0，`StartServices` 从 47 秒降到 3.4 秒。

**但 EGL 还是失败。** 因为这治的是「卡顿」，不是「协议不存在」。

## 五、第三幕：换栈——ANGLE + Vulkan

既然 goldfish 那条路走不通，就换 crosvm 官方（Cuttlefish）的栈：

```
OpenGL ES → libEGL_angle → ANGLE → Vulkan → gfxstream → virtio-gpu
```

需要三样东西同时到位：

- `ro.hardware.egl=angle`
- `ro.hardware.vulkan=pastel`（提供 `VK_KHR_android_surface`）
- `hwcomposer.ranchu`（GPU 合成 + DRM 输出）

第一次尝试，`vulkan.pastel` 直接把 ANGLE 拉起来了：

```
RenderEngine: renderer : ANGLE (Google, Vulkan 1.2.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver-5.0.0)
```

那一刻 `no suitable EGLConfig` 终于消失了。虽然 `vulkan.pastel` 是 **SwiftShader 软件 Vulkan**，但至少整条链路是通的。

## 六、第四幕：HWC2 的连环塌方

EGL 通了，但 SurfaceFlinger 还是被 Watchdog 杀。这次问题在 **HWC2**。

`hwcomposer.drm_minigbm` 报：

```
getDisplayConnectionType failed: Unsupported (8)
display is disconnected
```

drm_hwcomposer 需要 DRM atomic modeset，而 virtio-gpu 的 DRM 不支持。

换成 goldfish 的 `hwcomposer.ranchu`（`GuestComposer` + `DrmPresenter`），又踩了两个坑：

1. `cuttlefish::GetDeviceConfig()` 在没有 cuttlefish 设备配置时**空指针崩溃**
2. 修完之后，`GuestComposer` 用 `ro.hardware.vulkan == "pastel"` 判断是否 cuttlefish——而我们正好把 vulkan 设成了 pastel，于是又走进崩溃路径

最后用自定义的设备树属性做判别（绕开 `ro.hardware.vulkan == "pastel"` 这条判断），才彻底修好。

启动链路里还有一堆看起来无关、实际卡住启动的东西：

**`ro.sf.lcd_density` 没设置。** 这个属性原本由 `qemu-props` 从 AVD 配置注入，crosvm 没有 goldfish pipe，永远注入不了：

```
E SurfaceFlinger: ro.sf.lcd_density must be defined as a build property
```

内置 `ro.sf.lcd_density=320` 后解决。

**sensors HAL 直接 abort。** `android.hardware.sensors@2.1-impl.ranchu` 的 `MultihalSensors` 构造函数里要打开 `/dev/goldfish_pipe`，失败就 `abort()`，SystemServer 卡在 `SystemSensorManager.nativeCreate` 被 Watchdog 杀。把 `/vendor/etc/sensors/hals.conf` 置空、让 multihal 以零传感器启动后，服务正常注册。

**minigbm allocator 的 SELinux 标签。** AOSP 规则只匹配 `@4.0-service`，不匹配 `.minigbm` 后缀，补一条 `file_contexts` 映射到 `hal_graphics_allocator_default_exec`。

## 七、第五幕：BOOT_COMPLETED

当以上全部到位后，日志里终于出现：

```
I ActivityManager: Posting BOOT_COMPLETED user #0
I ActivityManager: Finished processing BOOT_COMPLETED for u0
```

随后是各应用收到广播：

```
I ImsResolver: Received BOOT_COMPLETED
D CellBroadcastReceiver: onReceive: BOOT_COMPLETED
```

Android 在 crosvm 上，**跑起来了**。

## 八、第六幕：自编 gfxstream

启动通了，但 Vulkan 还是 SwiftShader 软件实现。要硬件加速，就得让 guest 的 `vulkan.ranchu` 连上宿主 GPU。

问题是：crosvm 的 gfxstream 后端是 `libgfxstream_backend.dll`，模拟器自带的版本和我们 crosvm 的 rutabaga 版本对不上 API。

于是我们决定**自己编一个**：

- 用 **clang-cl**（而不是 MSVC 的 cl）：一次性消掉 VLA、语句表达式、`__typeof__`、`__atomic_*` 等所有 GNU 扩展问题
- 把 perfetto 换成 **no-op 桩**（老版本 perfetto 只支持 GCC/Clang）
- 写了 **33 个 `stream_renderer_*` 旧 API 的兼容层**，映射到新的 `gfxstream_backend_*` / `pipe_virgl_renderer_*`

最后一个 bug 特别隐蔽：新旧 API 的 renderer flags **bit5 极性相反**。

```c
// 旧 (rutabaga 0.1.90): bit5 = USE_VK   （启用 Vulkan）
// 新 (gfxstream):       bit5 = NO_VK    （禁用 Vulkan）
```

crosvm 传 `0x131`（bit5=1，请求 Vulkan），新 DLL 理解成「禁用 Vulkan」。翻转这一位之后：

```
gfxstream_backend_init:350 Vulkan enabled? 1
```

到 12 月 12 日，状态是：

| 项 | 状态 |
| --- | --- |
| crosvm 下 BOOT_COMPLETED | ✅ |
| HWC2 GPU 合成（GuestComposer + DRM） | ✅ |
| ANGLE + OpenGL ES 3.1 | ✅ |
| Vulkan | SwiftShader（软件）；硬件推进中 |
| 画面 | ❌ 黑 |

## 九、第七幕：黑屏七十二小时

> 系统起来了，屏幕还是黑的。
>
> 结论先说：黑屏不是「图形栈没通」，而是**四个彼此独立的 bug 叠在一起**，其中三个属于「代码看起来对、实际从未被执行」。

### 9.1 先承认一件事：我一开始判断错了

BOOT_COMPLETED 之后，我的第一反应是「GPU 链路还有问题」，于是花了大量时间在 ASG 共享内存、fence、capset 上。

这些确实有真问题，也都修好了：

```
slirp: forwarding 127.0.0.1:5555 -> 10.0.2.4:5555
[gfxstream] createContext id=2 name=android.hardwar
[gfxstream] ASG cmd opcode=0x1001 ctx=2
[gfxstream] ASG cmd opcode=0x1003 ctx=2
[gfxstream] PING_WITH_RESPONSE resourceId=2
R3D: id=2 target=2 format=67 bind=0x50140008 w=1280 h=720 d=1
submit3d: flags=0x1 fence=2
```

ASG ping 返回 `12288 1048576`（ring 存储 12 KiB + 写缓冲 1 MiB），fence 从 1 到 52 全部立即 `OkNoData`，宿主 GPU 被正确识别成 `NVIDIA GeForce GTX 1060 3GB, Vulkan 1.4.312`，`externalMemoryMode: OpaqueWin32`。

**链路是通的。** 但窗口依然全黑。

真正的教训是：**「链路通」和「有人往链路里送帧」是两件事。** 我一直在检查管道，却没检查有没有人开水龙头。

### 9.2 换方法：把每个入口都插桩

之前所有判断都基于「读代码推测」，这在跨十几个组件的系统里非常不可靠。于是我换了个笨办法：**给 HWC2 的每一个方法入口打日志**。

```cpp
HWC2::Error Display::getConfigs(uint32_t* outNumConfigs, hwc2_config_t* outConfigs) {
  ALOGW("EASYDROID D:getConfigs");
  ...
}
```

一共插了 18 个方法，再加一个 `Device::getFunction`（记录 SurfaceFlinger 请求的每一个函数指针）。

一次启动，答案就出来了：

```
GC:init
GC:createDisplays
D:init
D:getConfigs -> 1 configs
D:getDisplayAttribute field=1..7
D:getActiveConfig
D:getType -> 0            ← Physical，正确
D:setPowerMode mode=2
D:setVsyncEnabled enable=1
D:setVsyncEnabled enable=2
──────────────────────────────
createLayer      = 0
validateDisplay  = 0
presentDisplay   = 0
```

**SurfaceFlinger 从头到尾没有创建过任何一个 layer。**

没有 layer 就没有内容，没有内容就不需要合成，`presentDisplay` 永远不会被调用。窗口当然是黑的。

这一张日志，抵得上之前几天的瞎猜。

### 9.3 坑一：VSYNC 根本没有实现

顺着 `setVsyncEnabled` 往前查，发现 `GuestComposer` 里：

```bash
$ grep -rn "vsync\|VSYNC" GuestComposer.cpp GuestComposer.h DrmPresenter.cpp DrmPresenter.h
（空）
```

**一个 VSYNC 相关的字都没有。**

SurfaceFlinger 的合成节拍完全由 VSYNC 驱动：收到 VSYNC → 检查有没有需要重绘的 layer → `validateDisplay` → `presentDisplay`。没有 VSYNC，它就一直等。

于是补了一个 60Hz 的生成器（`std::this_thread::sleep_until`，每帧 16667 微秒，通过 `HWC2_PFN_VSYNC` 回调投递）。

### 9.4 坑二：参数顺序传反，60 次/秒的错误

加上生成器后，日志变成这样：

```
E HWComposer: onVsync failed for HWC display 1797137514162442000: Invalid HWC display
E HWComposer: onVsync failed for HWC display 1797137514179197000: Invalid HWC display
```

`1797137514162442000` 这个数一眼就不对——它是**纳秒时间戳**，却被当成了 display id。

`HWC2_PFN_VSYNC` 的签名是：

```c
void (*)(hwc2_callback_data_t callbackData, hwc2_display_t display, int64_t timestamp)
```

我把 `display` 和 `timestamp` 写反了：

```cpp
// 错的
vsync(it->second.data, ts, mDisplays.begin()->first);

// 对的
vsync(it->second.data, mDisplays.begin()->first, ts);
```

改完，`Invalid HWC display` 从 12+ 次直接归零。

> 这个坑值得单独说：C++ 的函数指针强转（`reinterpret_cast<HWC2_PFN_VSYNC>`）不会做任何参数类型检查，两个参数都是整数，编译器毫无怨言。**能编译、不崩溃、日志还在刷**——只是语义全错。

### 9.5 坑三：`setPowerMode` 用 `Unsupported` 卡死了状态机

VSYNC 通了，还是不合成。日志显示：

```
SurfaceFlinger: Setting power mode 2 on display 4619827259835644672
```

`2` 是 `DozeSuspend`（挂起）。而我们的实现：

```cpp
if (mode == HWC2::PowerMode::Doze || mode == HWC2::PowerMode::DozeSuspend) {
  ALOGE("%s display %" PRIu64 " power mode %s not supported", ...);
  return HWC2::Error::Unsupported;     // ← 问题在这
}
```

这个「诚实」的返回值把 SurfaceFlinger 的电源状态机卡住了：它请求进入 doze，被拒绝，于是**再也没有走到 `On`**。

修法很朴素——接受所有模式，只记录不拒绝：

```cpp
// EasyDroid: accept every power mode, including Doze and DozeSuspend.
//
// SurfaceFlinger drives its power state machine through this call. Rejecting
// the doze modes left the display stuck so the transition to On never
// happened, VSYNC was disabled, and nothing was ever composited.
mPowerMode = mode;
return HWC2::Error::None;
```

> 教训：HWC 是**状态机的一部分**，不是纯查询接口。返回 `Unsupported` 意味着「我无法进入这个状态」，调用方会据此停止推进，而不是回退。

### 9.6 坑四：`getDisplayConnectionType` 是 HWC2.4 的 API

有一类错误特别迷惑：

```
E HWComposer: getDisplayConnectionType: getDisplayConnectionType failed for display 4619827259835644672: Unsupported (8)
F SurfaceFlinger: Missing internal display after registering composer callback
```

`Missing internal display` 意味着 SurfaceFlinger 认为**这台设备没有内置屏**——那它当然不会合成任何东西。

原因：`getDisplayConnectionType` 是 **HWC2.4** 才引入的接口，而设备报告的版本是：

```cpp
common.version = HWC_DEVICE_API_VERSION_2_0;
```

Android 12 对 2.0 设备会回退到 `getDisplayType`，这条路我们实现了（返回 `Physical`），所以后来 `Missing internal display` 归零。

但更早一步的坑是：为了绕开这个，我先给设备树加了

```
hwservicemanager.external.displays=0,1280,720,160,160
```

用**外部屏**的方式让 SurfaceFlinger 至少能拿到一块屏。这个改动救活了启动流程，也埋下了后面「SF 不建 layer」的伏笔——**外部屏不是主屏，主屏缺失时图层创建路径会静默失败**。

### 9.7 坑五：HWC 选错了实现

goldfish 提供几套 HWC 实现，选错会得到完全不同的行为：

| 实现 | 呈现方式 | 适用 |
|---|---|---|
| `hwcomposer.drm_minigbm` | 直接 DRM | 有真实 DRM 设备 |
| `GuestComposer`（`hwcomposer.ranchu`） | `DrmPresenter` → `drmModeSetCrtc` | Cuttlefish |
| `HostComposer` | gfxstream `HostConnection` over ASG | Android 模拟器原生路径 |

我先用了 `drm_minigbm`，得到 `getDisplayAttribute ... BadConfig`；换 `GuestComposer` 后 `BadConfig` 消失、窗口也出来了，看起来是对的——但它的呈现依赖 guest 内核发出 `SET_SCANOUT` / `RESOURCE_FLUSH`，而这两个命令**在 crosvm 日志里从来没出现过**。

换 `HostComposer` 后 `HostConnection` 建立成功，`ResourceCreate3d` 从 1 增加到 3，但 `presentDisplay` 依然是 0——因为 `HostComposer` 走的是 ASG 内部协议，不经过 HWC 的 present。

> 这三条路各修好了一部分，但没有一条单独走通。这是整件事最消耗时间的地方。

### 9.8 内核 panic 三连

调试期间 guest 反复 panic，每次都是不同原因，每次都要重编内核/镜像：

**① zram 与 `do_swap_page`**

```
Kernel panic - not syncing: Fatal exception in interrupt
RIP: do_swap_page
```

crosvm 下内存压力触发 zram 换页，走到一条不支持的路径。处理：关掉 zram（`swapon_all` 注释、`fstab.ranchu` 去掉 swap 行）。

**② goldfish 模块破坏内核 VMA 记账**

```
BUG: non-zero pgtables_bytes on freeing mm
RIP: __rb_insert_augmented / copy_page_range / __put_anon_vma
```

`goldfish_pipe` / `goldfish_sync` / `goldfish_battery` 在 crosvm 下没有对应设备，加载后注册了错误的回调，破坏 VMA 记账。处理：从 vendor ramdisk 的模块列表里排除它们。

**但这里我犯过一个代价很大的错误**：顺手把 `goldfish_address_space.ko` 也排除了。它是 **ASG 的设备驱动**（`/dev/goldfish_address_space`），排除后 ASG ping 全部卡在 `EBUSY`，图形栈直接报废。

**③ `intel_pstate` 读未实现的 MSR**

```
unchecked MSR access error: RDMSR from 0x1ad at rIP: ... (core_get_turbo_pstate+0xa/0x80)
Kernel panic - not syncing: Fatal exception
```

`intel_pstate` 在 `core_get_turbo_pstate()` 里读 MSR `0x1ad`（turbo ratio），WHPX 不模拟这个 MSR，未检查访问直接致命。处理：排除 `intel_pstate.ko`。顺带一提，这个 panic 是**间歇性**的——取决于模块加载时机，所以很容易被误判成「随机崩溃」。

### 9.9 窗口：三个独立的小 bug

**① 16 个黑色窗口。** crosvm 给每个 scanout 都建窗口，一次性弹出 16 个黑框。原因是窗口创建时就带了 `WS_VISIBLE`。

**② 窗口不显示。** 去掉 `WS_VISIBLE` 后变成 0 个窗口——因为 `WS_POPUP` 不带 `WS_VISIBLE` 就是隐藏的，而 crosvm 自己从不调用 `ShowWindow`。正解：在 `Surface::new` 里，当 `!display_params.hidden` 时显式 `window.show()`。

**③ 窗口是 1×1。** crosvm Windows 的窗口管理器原本是 `NoopWindowManager`，不做任何尺寸计算。换成真实实现后按显示器工作区等比缩放，窗口变成 `1280x720 @ (160,70)`。

### 9.10 网络：从「crosvm 不支持」到「自己补 slirp hostfwd」

画面卡住之后，我意识到缺一个东西：**`dumpsys SurfaceFlinger`**。而要 adb，就得先有网络。

查下去发现三层障碍：

**① `--net` 在 Windows 上是编译期排除的**

```rust
#[cfg(all(unix, feature = "net"))]
use device_virtio_net::NetParameters;
```

Windows 只有 `--vhost-user-net`。

**② slirp 没有端口转发**

```rust
let disable_access_to_host = !cfg!(feature = "guest-to-host-net-loopback");
```

默认 `disable_access_to_host = true`——**guest 连宿主都访问不到**。这解释了为什么 `adb connect 10.0.2.15` 直接超时。

**③ vsock 只支持 guest 主动发起**：adbd 在 guest 监听 vsock:5555，宿主无法主动连入。

于是我做了三件事。**启用 feature**（crosvm 根 `Cargo.toml`）：

```toml
guest-to-host-net-loopback = ["net_util/guest-to-host-net-loopback"]
```

**自己补上 `slirp_add_hostfwd`**。上游 `libslirp-sys` 只导出 `slirp_init` / `slirp_cleanup`，我直接在 vendored 的 `libslirp-rs` 里声明并封装：

```rust
extern "C" {
    fn slirp_add_hostfwd(
        slirp: *mut Slirp, is_udp: c_int,
        host_addr: in_addr, host_port: c_int,
        guest_addr: in_addr, guest_port: c_int,
    ) -> c_int;
}

impl<H> Context<H> {
    pub fn add_host_forward(&mut self, host_addr: Ipv4Addr, host_port: u16,
                            guest_addr: Ipv4Addr, guest_port: u16) -> std::io::Result<()> {
        let ret = unsafe {
            slirp_add_hostfwd(self.slirp, 0, host_addr.into(), host_port as c_int,
                              guest_addr.into(), guest_port as c_int)
        };
        if ret < 0 { return Err(...); }
        Ok(())
    }
}
```

**在 handler 里接线**：

```rust
let adb_port: u16 = std::env::var("EASYDROID_ADB_PORT")
    .ok().and_then(|v| v.parse().ok()).unwrap_or(5555);
context.add_host_forward(Ipv4Addr::LOCALHOST, adb_port, dhcp_start_addr, adb_port)?;
```

日志立刻给出证据：

```
slirp: forwarding 127.0.0.1:5555 -> 10.0.2.4:5555
net_syslog.log: vhost-user net device ready, starting run loop...
```

`adb connect` 从 `failed to connect` 变成 `offline`——**端口通了**，只差 guest 侧 adbd 监听 TCP（补 `service.adb.tcp.port=5555` 后，guest 日志出现 `adbd listening on tcp:5555`）。

**但最后一步卡住了**：guest 内核里只有 `virtio_blk` / `input` / `gpu`，**没有 virtio_net**。crosvm 的 net backend 进程在跑、设备创建代码 `create_vhost_user_net_device` 也在，但 PCI 设备没枚举出来。

而要继续往下查，必须有 `dumpsys SurfaceFlinger`；要 adb，就必须先补完 virtio-net。**三个问题串成了一条链。**

## 十、第八幕：18 小时，从黑屏到「有窗口」

到 12 月 19 日，网络通了、HWC 也「看起来对了」，但窗口还是一张黑图。这一轮 18 小时排查，把「静默失败」一个个变成会说话的错误。

- crosvm（Rust，debug 构建）
- gfxstream host（MSVC 构建的 `gfxstream_backend.dll`）
- AOSP guest（x86_64，自定义产品）
- 启动参数（简化）：`--gpu "backend=gfxstream,egl=true,glx=false,gles=true,surfaceless=true,vulkan=false,displays=[[mode=windowed[1280,720],hidden=false,refresh-rate=60]]"`

### 10.1 先确认：到底在不在画

- `SurfaceFlinger is starting` 有；
- `presentDisplay called` 有（最多 70+ 次），但很多次是 `empty composition`；
- `glDrawArrays`、`glEGLImageTargetTexture2DOES`、`glBufferSubData` 这些 GL 调用在 host 侧能看到（说明命令流是通的）；
- host 的 `gpu cmd: ResourceFlush` 有 24 次——**guest 确实把帧 flush 到 host 了**。

所以不是「完全没画」。那就得往下钻。

### 10.2 那些「静默失败」：GL 命令被一点点吃掉

**`initGl` 在 FrameBuffer 初始化之前调用。** gfxstream 的 `render_thread.cpp` 在 `FrameBuffer` 异步初始化完成之前就调 `initGl`，结果 `m_glInfo` 从来没被创建 → **所有 GL 命令被静默丢弃**。把 `initGl` 挪到 `waitUntilInitialized()` 之后，GL 管线才通。

**flags 探针把流「撕碎」。** gfxstream 的 host 用一个探针来同步 guest 的 clientFlags（4 字节）。原来的实现只认得 renderControl 的 opcode；GL 命令（opcode 2048 起）全被当成垃圾逐字节丢掉 → 整条流被撕碎，后来出现 `opcode=1112014848`（= 50.0f）这种浮点垃圾包头。修法：只认 `firstWord==0 && secondWord 是合法 opcode`，否则不动。

**包头合法性 + 别要求 4 字节对齐。** 加了 header 校验：opcode 必须在 2048..4000 或 10000..10050，长度 8..1MB。但**一度顺手加了 `packetLen % 4 == 0`**，结果 `glEGLImageTargetTexture2DOES` 的长度可以是 3985、1179（不是 4 的倍数）→ 被当成垃圾丢掉 4 字节 → 流全错位。GLES 包并不保证 4 字节对齐，这个检查后来又去掉了。

**`type1Read` 的「放不下」。** `ring_stream.cpp` 里，`type1Read` 遇到「这个 xfer 放不进调用方剩余的 buffer」时直接 `return` 不消费；而 `readRaw` 的 `while (count < wanted)` 会**无限重试**。观测：host 日志每秒几万行 `type1Read hdr i=0/1 off=786432 size=653`，`main_stderr` 一度涨到 6GB。修法：部分拷贝 + 余量 stash（`mReadBuffer`），消费掉 ring entry，下次 `readRaw` 从 stash 续上。修完之后还有「每轮消费一点又回到同一个 header」的变体，于是又加了 `stuckOnSameHeader` 判断：比较循环前后 buffer 头的 header，一样就丢 4 字节重同步。

### 10.3 `system.img` 从来没更新过（花了最久）

改了一堆 `frameworks/native`（AutoBackendTexture）、`external/skia`、`frameworks/base`（SystemUI）的代码，一直以为「改了生效了但没用」——直到发现：**我们一直只上传/部署 `vendor.img`**，`system.img` 还是 12 月 13 日的旧镜像。

所有 system 侧的改动、包括我加的诊断日志，全都没在 VM 里跑过。（那些「加日志没看到」的诡异现象，全都是这个原因。）

补救：`system.img` 有 731MB，直接下载太慢（GitHub 代理 150KB/s）。做法是：远端按 8MB 分块算 md5 → 和本地比对 → 只对变化的块发 HTTP Range 请求补下来 → 写回本地镜像对应偏移。第一次对比 88 块里坏了 60 块（断点续传拼错过），又用同样的分块 md5 逐块修复到 MD5 完全一致。

### 10.4 `glBufferSubData` 把 payload 送去了另一个 ring

 guest 端（`gl2_enc.cpp`）生成的 `glBufferSubData_enc`：

```c
buf = stream->alloc(8 + 4 + 4 + 4);   // 只分配 20 字节包头
memcpy(ptr, &totalSize, 4);           // 但 totalSize 已包含 payload 长度
stream->flush();
stream->writeFully(&__size_data, 4);  // 这 4 字节走 type3 ring
stream->writeFully(data, __size_data);// payload 也走 type3 ring
```

host 从 type1 ring 读到包头（`totalSize` 已含数据），去读数据时数据却去了另一个 ring → 两个 ring 交织 → **顶点数据里的浮点数被当成包头**：`opcode=1115684864`（=64.0f）、`opcode=1112014848`（=50.0f）。修法：**整包一次 `alloc(totalSize)`，payload 用 memcpy 内联**。同样的毛病还有 `glBufferData`、`glTexImage2D`、`glTexSubImage2D`，一并改了。

### 10.5 shader / program 的「名字空间」错配

`glCreateShader` 里：

```cpp
genName(shaderProgramType, 0, true);                 // ShaderProgramType 枚举
setObjectData(NamedObjectType::SHADER_OR_PROGRAM, ...); // 另一个枚举
```

`genName` 用的是 `ShaderProgramType`（VERTEX_SHADER 等），而后面所有查找（glShaderSource/glCompileShader/glAttachShader/glLinkProgram/glGetShaderiv…）都用 `NamedObjectType::SHADER_OR_PROGRAM` → 查不到 → **全部 GL_INVALID_VALUE 0x501**。Skia 拿不到链接好的 program，SurfaceFlinger 卡在 `readFully`。`glCreateProgram` 同理。修法：统一用 `NamedObjectType::SHADER_OR_PROGRAM`。

### 10.6 `getGLString` 返回 NULL → SurfaceFlinger 段错误

`GLExtensions::initWithGLStrings` 把 `glGetString(...)` 的返回值直接丢给 `String8::setTo()` → `strlen(NULL)` → SIGSEGV。guest 的 `getGLString` 有多处 `return NULL`（context 为空、strPtr 为空、extensions 空、hostStr 为 NULL）；host 的 `getGlString` 也可能回空串。修法：host 侧四个标准 GL 字符串永远非空；guest 侧所有 NULL 出口换成合法兜底；`glGetString` 四个名字加非空保护。

### 10.7 最后一击：`gfxstream_display` feature 没开

`gpu_display/src/gpu_display_win/surface.rs` 里：

```rust
#[cfg(feature = "gfxstream_display")]
extern "C" { fn gfxstream_backend_setup_window(...); }
```

而我们的构建命令是 `--features gfxstream,whpx,guest-to-host-net-loopback`。`gfxstream_display` 是**另一个** feature，没开 → `gfxstream_backend_setup_window` 那行被 `#[cfg]` 直接编译掉 → **gfxstream 永远拿不到窗口**。

后果写在 `frame_buffer.cpp` 的 postImpl 里：

```cpp
if (m_subWin) { sendPostWorkerCmd(std::move(postCmd)); }
else { /* If there is no sub-window, don't display anything */ }
```

`m_subWin` 是空的 → 每一次 post 都被静默丢弃。实测：`FrameBuffer::postImpl` 被调 33 次、colorBuffer 也找到了，但 `DisplayGl::post` **一次都没有**——全被这个 if 拦住了。

补的内容：启用 `gfxstream_display` 后链接报 `LNK2019: __imp_gfxstream_backend_setup_window` → 发现 `gfxstream_backend.lib` 是旧 import lib，从新构建复制；新 crosvm 变成动态导入 `gfxstream_backend.dll` → 启动 `0xC0000135`（DLL not found）→ 补一份 `gfxstream_backend.dll`。

结果：`DisplayGl::post` **0 → 120 次**，`layers=1`、`cb≠null`、`overlay=1`、`surface≠null`。

### 10.8 窗口：从「1×1 的 POPUP」到「有标题栏但客户端区黑」

- crosvm 的窗口是 `WS_POPUP`，无标题栏、无任务栏按钮；上游 `window_manager.rs` 的 `set_initial_window_pos` 是 **noop**，窗口停留在 `1×1`。
- 实现 `WindowManager::set_initial_window_pos`（按显示器工作区算 1280×720、居中），`surface.rs` 在 surface 绑定时调用 `window.show()`；
- 把 `dw_style` 改成 `WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN` → 标题栏 + 任务栏按钮出现。

到 12 月 19 日深夜：能启动、能合成、`DisplayGl::post` 120 次、窗口有标题栏，但**客户端区仍然是一张黑图**（截图的非黑像素只来自标题栏）。

## 十一、之后：桌面、输入、电池与硬件 Vulkan

### 11.1 12 月 20 日：黑帧的最后一刀

黑屏的最后根因不在链路，而在 **合成方式**：gfxstream 下 `GuestComposer` 的 Device 合成路径产出了黑帧。强制 `GuestComposer::validateDisplay()` 全部走 Client 合成后，桌面终于可见。

### 11.2 键鼠：不是没收到，是「被当成断开」

窗口能看之后，键鼠完全没反应。日志显示 host 事件确实到达 crosvm 并 dispatch 到 `Touchscreen` 设备，但 guest 收不到。

根因：crosvm virtio-input 把 Windows 命名管道空闲读返回的 `WouldBlock`（`ERROR_NO_DATA`，os error 232）当成了「设备断开」，三个输入 worker 在启动约 5 秒后全部退出。之后的点击都写进了没人读的管道。

修复在 `devices/src/virtio/input/mod.rs`：`EventsReadError` 若为 `WouldBlock` 就 sleep 1ms 继续轮询，只有其它错误才退出。改完 EventDevice drop 从 3 条变 0，触摸、键盘都通了。

### 11.3 电池：把 GoldfishBattery 移植到 Windows

crosvm 的 Windows 版没有 Goldfish 电池设备。把 `GoldfishBattery`（MMIO + AML + IRQ）移植到 x86_64 Windows 设备注册处，并加 `--battery type=goldfish`，guest `healthd` 开始持续上报：

```
healthd : battery l=50 v=0 t=0.0 h=1 st=1 c=900000 fc=300000 cc=10 chg=a
```

### 11.4 终端窗口：三层根因

1. crosvm 主程序是 console 子系统 → 改成 `#![cfg_attr(windows, windows_subsystem = "windows")]`，PE subsystem=2；
2. crosvm 再 fork 的 block/net/gpu/metrics 子进程没设 `CREATE_NO_WINDOW` → 在 broker 的 `spawn_unsandboxed_child` 补上；
3. app 侧由 Rust 直接 spawn crosvm（不再经过 PowerShell/VBS），并修掉启动时 `curl.exe` / `wmic.exe` 这类没隐藏控制台的探测。

### 11.5 硬件 Vulkan：两条死路与第三条路

12 月 20 日先撞了两堵墙：

- **ANGLE D3D11**：初始化成功、能到第一次 present，但随后崩在 ANGLE `libGLESv2` 的 `glDrawElements`（每份崩溃 dump 的栈顶都是 `GL_DrawElements`）。试过 16-bit 索引、索引偏移修正、`glDrawArrays` 展开顶点——`glDrawArrays` 确实绕过了这个崩溃，但紧接着崩在 NVIDIA D3D11 用户态驱动 `nvwgwgf2umx.dll` 的窗口 present 路径。
- **blit 直呈现**：`PostMode=blit` 用 `glBlitFramebuffer` 完全绕开 `TextureDraw`，0 崩溃，但画面全黑、guest 卡在 Keyguard。

12 月 25 日走通的是第三条路：**ANGLE Vulkan + gfxstream `wsi=vk`**。

关键前置发现：ANGLE 2.1.27045 的 `ANGLE_USE_CUSTOM_LIBVULKAN` 会在 **libEGL 同目录**找 `vulkan-1.dll`，找不到就报 `Internal Vulkan error -3 / found 0 configs`——把 `vulkan-1.dll` 放进 ANGLE 目录、并把系统 Vulkan loader 留给 gfxstream 之后，整条路才通。

最终配置：

```
PATH = gfxstream(C15781) + angle27045_vk + System32
ANGLE_DEFAULT_PLATFORM=vulkan
VK_ICD_FILENAMES / VK_DRIVER_FILES = nv-vk64.json
--gpu "...vulkan=true,wsi=vk,displays=windowed[1280,720]"
```

`wsi=vk` 才是真正的开关（VulkanNativeSwapchain → CompositorVk + DisplayVk），`vulkan=true` 单独没用。这一版启动到了**中文 Lawnchair 桌面**，`presentDisplay` 约 2000 次。

## 十二、截至 2026-12-25 的现状

| 项 | 状态 |
| --- | --- |
| crosvm 下 BOOT_COMPLETED | ✅ |
| 真实桌面（Lawnchair，中文） | ✅ SwiftShader 与硬件 Vulkan 都能到桌面 |
| 键鼠 | ✅（`WouldBlock` 修复后） |
| 电池 | ✅ `healthd: battery l=50 ... chg=a` |
| 中文 / 时区 | ✅ zh-CN + Asia/Shanghai |
| 硬件 Vulkan | ⚠️ 能到桌面，但 guest `RenderThread` 随机 `SEGV_ACCERR`（8 次，settings/systemui/lawnchair；`#00 memmove` 在 `/dev/dri/renderD128` 映射，故障地址在页边界、`len 0x3000`＝ASG ring 存储 12288 字节）；SwiftShader 参考 run 为 0 |
| D3D11 + wsi=vk | ⚠️ 0 崩溃，但 present 只爆一小段就停（22 次 vs 正常 2000+），随后 `ANR in com.android.systemui` → `BOOT TIMEOUT`；Watchdog 栈是 `HardwareRenderer.nSetStopped ← ViewRootImpl.draw ← Choreographer.doFrame`，host 停在 `FrameBuffer::postImpl`；`-c 8`、关开机动画都不能绕过 |
| 多分辨率 | ⚠️ 参数链路已在（`displays=windowed[w,h]` + multi-touch），1600×900 未确认；letterbox 版与 Vulkan 冲突（ntdll heap corruption / post=0） |
| 网络 | ⚠️ initramfs 缺 `virtio_net.ko`；补齐后暴露出 crosvm vhost-user-net 的 `WorkerNotFound` bug（`Option<&Option<_>>` 恒为 `Some`），已修，但 eth0/ping 尚无证据 |
| 声音 | ❌ 5.10 内核源码里没有 virtio-snd；从 6.1 回移能编过，但新内核启动极慢，已回档 |
| 低内存 | ⚠️ 2048MB 能偶尔到桌面但不稳；balloon stats 显示仍有 1.2GB 可用、无 OOM——崩溃与内存无关，是上面的渲染问题 |
| 开机动画 | ⚠️ 原 zip 只播 1.2 秒；重建循环版时帧数据一度全变成 14 字节空文件（所以全黑），已用原帧重建写入 `product.img`，画面仍未确认 |
| 窗口缩放 | ⚠️ 全窗口拉伸可用；letterbox 等比版本只在非 Vulkan 下验证过 |

## 十三、这次真正学到的东西

**① 能编译 ≠ 会执行。** 三个最大的坑（VSYNC 缺失、参数顺序、power mode）都属于这一类：代码编译通过、逻辑看起来合理、日志还在刷，但**那行代码从未被执行，或者执行了但语义相反**。同样，「system.img 没更新」和「feature 没开」也是这个问题——**代码真的被编译、被部署了吗？**

**② 日志要打在返回处，不是入口。** 我最初把 `ALOGW("getConfigs -> %u", *outNumConfigs)` 打在函数入口，打印的是未初始化的输出参数，看起来像「返回 0 个配置」，白追了一轮。

**③ 一个变量一次改动。** 有几次同时改了设备树属性 + HWC 实现 + 内核模块，行为变化后完全无法归因。

**④ `Unsupported` 是有语义的。** HWC 的很多接口参与状态机。返回 `Unsupported` 不是「我不支持这个可选功能」，而是「我无法进入这个状态」，调用方会停在那里。

**⑤ 别顺手扩大排除范围。** 排除 `goldfish_*` 修好了 panic，但顺手多排了 `goldfish_address_space.ko`，直接把 ASG 打死。

**⑥ 「链路通」≠「有人在送帧」。** 检查管道之前，先确认有人开水龙头。

**⑦ 把静默失败变成会说话的错误。** 黑屏不会告诉你为什么，只能一层一层给它装上嘴。

**⑧ 截图要置顶。** `CopyFromScreen` 前记得 `SetForegroundWindow` / `SetWindowPos(HWND_TOPMOST)`，否则截到的是盖在上面的窗口。

## 十四、下一步

1. **硬件 Vulkan 的 `RenderThread` SEGV**：collapse 到 ASG ring 页边界的 `memmove`（`len=0x3000`），要么修 gfxstream 的 ring 边界处理，要么换 ANGLE/ring 对齐。
2. **D3D11 + wsi=vk 的 post wedge**：`DisplayVk` 的 `vkAcquireNextImageKHR` 没有超时，present 一小段后整体卡死，需要给 swapchain 路径加诊断与兜底。
3. **virtio-net / 声音 / 低内存 / 开机动画**：前两者卡在 guest 内核能力（模块缺失、驱动缺失），后两者是配置与镜像问题。
4. 目标：下一个版本做到开箱即用；在那之前，SwiftShader 是能稳定进桌面的兜底。

---

*EasyDroid 是宿主侧（Windows 桌面模拟器），WindyDroid 是系统侧（AOSP 设备树与镜像）。两者通过 GitHub Releases 交换镜像。*

*本文合并自 2026 年 12 月的三篇调试记录；原文归档在 `Archive/easydroid-crosvm-series/`。*



## 十五、两天之后：截至 2026-12-27 的现状

12 月 25 日这篇结尾的「下一步」里，最重的是 guest `RenderThread` 的 SEGV 和 D3D11 的 post wedge。
12 月 26 日白天把这两个案子结了——glyph atlas 的越界读、以及 AOSP 12 r34 缺的 12L 补丁
（SystemUI 的 `AssistManager`），记在《「什么都没改，怎么又崩了？」》里。
这一节只记 12 月 26 日晚上到 27 日凌晨的变化：桌面能看见了，接下来轮到**卡顿、声音、存储、键位、窗口**。

### 15.1 卡顿：三个噪声源，一个真凶

`top` 里 400% CPU 有 200% 是 idle，系统却卡得没法用。查下来是三个叠加的噪声：

- **rild 死循环**：cuttlefish 的 `libgoldfish-rild` 在没有 qemu modem 端口时 `mainLoop` 空转、不停 `RLOGD`，长期占掉一个大核；
- **KFENCE 的 preemptible BUG 栈**在串口上一遍遍刷；
- hwcomposer 每帧 12 条 `EASYDROID` ALOGW，加 `androidboot.logcat=*:i` 全走串口。

在 boot 脚本里 `ctl.stop vendor.ril-daemon`（没有 modem 的 crosvm 里 rild 本来也无事可做），
启动参数加 `kfence.sample_interval=0`，hwcomposer 那些日志降为 `ALOGV`。结果：
**4 核里 388–389% idle、0% sys、0% iow，logd 从 top 里消失**。

### 15.2 声音：从没有驱动，到能出声

5.10 的 crosvm 内核源码里没有 virtio-snd。本轮把 `CONFIG_SND_VIRTIO` 编进 `kernel-ranchu`，
vendor 里补上 Audio HAL（448 帧）。媒体流能出声了；48 kHz 策略下 `Sample rate 48000 Hz,
HAL frame count 480`。

但**延迟还是大**：旧 HAL 下 AudioFlinger 的 track 报 `Latency 494ms`，AudioTrack buffer
`FrmCnt=22448 = 23×976`（→ afLatency ≈ 509 ms）来源还没查清。crosvm 的 win_audio 这一轮
把中间重采样缓冲的 `PERIOD_COUNT` 从 4 降到 2 做试验，44.1k 与 48k 两版轮流试。
结论只有一句：能出声，但离「不难受」还差得远。

### 15.3 存储与内存：能调，也能自动扩

- crosvm 内存 1024–16384 MiB 可调（默认 4096，上限取物理内存的 75%），设置里是一个 stepper + 预设；
- userdata 默认 **6 GiB**。设置里把 `storage.userDataMb` 调大后，**下次启动前**自动
  `e2fsck -f -y` + `resize2fs` 原地扩容，**数据保留**（静默用 WSL 的 e2fsprogs 1.47.2 兜底，
  失败回滚；只增不减）。存储设置页会直接写：「当前 8 GB → 下次启动自动扩容到 16 GB」——
  以前那句「改大小要重建数据分区」的文案删掉了。

### 15.4 输入：console pipe 不工作，换回 adb

26 日晚上曾把 crosvm 的按键注入改成写 guest 的 console named pipe
（`--serial type=namedpipe,…,console`）。实测**不生效**——往管道里写
`input keyevent KEYCODE_APP_SWITCH`，焦点纹丝不动。现在 crosvm 的输入走 adb：
`adb connect 127.0.0.1:<adbPort>`，然后 `adb shell input keyevent / tap / swipe`；
开机轮询里每 0.8 s 连一次，连上后每 10 s 续一次。

另一个坑更早理清楚：旧 config 的 `default` 方案是 **0 个绑定**，所以按 Esc 当然没反应。
现在默认方案自带 **Esc→返回、F1→主页、F2→最近任务**（加载旧配置时自动补），
模拟器窗口工具条上还加了 **返回 / 主页 / 多任务** 三个按钮，不必再怕「一进去就出不来」。
设置里也补回了 ADB 调试（开关 + 端口）。

### 15.5 窗口与前端：Material 3 重写、独立模拟器窗口、开机进度条

界面按 Material 3 重做（windybbs 的色板、Roboto Variable、64px top app bar、站点同款卡片与 chip）；
删掉两个示例插件，删掉 Fluent 风格切换（只留 Material）。还修了一个「设置点了没反应」的 bug：
`savePrefs` 只写 localStorage，内存里的 `prefs` 还是旧值，重绘后选中态就被改了回来。

窗口这边，给模拟器单独开了一个 Tauri 窗口（`emulator.html`）：里面有工具条和开机进度条
（读 guest boot 脚本的里程碑：`adbprop` → `hidden_api_policy` → `launcher drawn` → `focus` → `dnsok`），
开机完成才显示画面。踩到的坑是：crosvm 的可见窗口属于它的 **GPU 子进程**，不是主进程
——之前拿主进程 pid 去 `EnumWindows` 筛 `CROSVM_*`，永远匹配不到，所以 crosvm 窗口一直是独立
顶层窗口，Tauri 这边只剩空气。现在不再按 pid 筛，并 `SetWindowPos(HWND_TOP)` 把子窗口提到
WebView 之上。这部分刚提交，还没在真机上复核。

### 15.6 安装器：设计定了，还没写

安装器自带 crosvm 运行时（34 MB：`crosvm.exe` + `gfxstream_backend.dll` + `libslirp-0.dll` +
`r8Brain.dll` + debug CRT + `angle27045_vk`），装到 `$INSTDIR\crosvm\`。AOSP 的 8.17 GB 镜像
不随包：安装器从 **windyaosp** 读 `manifest.json`（每个文件的 size + sha256），缺什么下什么，
续传 / 重试 / SHA-256，最后写 `installed.json`。已有文件不重下，`userdata.img` 存在就不覆盖
（保用户数据）；磁盘不足、缺文件、被截短都能提前查出来。设计在
`docs/installer-design-20261227.md`，资源映射也提交了；下载器和 NSIS 钩子等镜像上传。

### 15.7 还没解决的

- **Cromite 会把 crosvm 打崩**：打开操作几下后，事件日志里 `crosvm.exe` 在 `ucrtbase.dll`
  以 `0xC0000409` 退出，stderr 最后一行是 `Encountered device lost`（`vk_decoder_global_state`）。
- **割绳子（Cut the Rope）** 安装后白屏、进不去。
- **竖屏不跟随**：应用请求竖屏时模拟器窗口不转。
- 声音延迟（14.2）。
- 设置页的 Material 3 重做仍然欠着；安装器下载器还没写。

### 15.8 截至 2026-12-27 的现状表

| 项 | 状态 |
| --- | --- |
| crosvm → AOSP 12 桌面 | ✅ |
| 窗口里显示真实画面 | ✅（blit 呈现路径） |
| 内嵌进 Tauri 的模拟器窗口 | ⚠️ 修复已提交、待真机复核 |
| 开机进度条（boot 脚本里程碑） | ⚠️ 同上 |
| 键位映射 / 默认返回键 | ✅ adb 注入 + Esc/F1/F2 默认 + 窗口按钮（待复核） |
| 声音（媒体） | ✅ 出声；延迟 ⚠️ |
| 内存 1–16 GiB 可调、userdata 6 GiB 自动扩容 | ✅ |
| 卡顿 | ✅ rild 停 + KFENCE 关 + hwcomposer 降噪后 389% idle |
| 稳定性 | ⚠️ Cromite 会打崩 crosvm（0xC0000409）；割绳子白屏 |
| 竖屏跟随 | ❌ |
| 安装器 | 📐 设计完，未实现 |
| 设置页 Material 3 重做 | ❌ 欠着 |


---

> 12 月 25 日那篇长文结尾，我们还在追 guest `RenderThread` 的随机 `SEGV_ACCERR`，并把嫌疑指向 ASG ring 的页边界。12 月 26 日，答案来了：**它不是 ASG ring**。同一天，另一个被掩盖的 Java 崩溃也浮出水面，窗口缩放、多分辨率、低内存和 Cuttlefish 迁移各推进了一截。这篇不按时间记流水账，按“案子”讲。

## 十六、两具尸体，别急着并案

上午把 host 侧的崩溃按住之后（呈现路径改走 `EASYDROID_POST_MODE=blit`，配合 Y-flip 的 DLL；F 组 host 崩 0/6），桌面总算能看见了。可接下来的日志里同时躺着两种死法：

- **native**：`Fatal signal 11`，`SEGV_ACCERR`，`#00 memmove`，`#01` 落在 `/dev/dri/renderD128` 的映射里，进程是 `settings` 或 `systemui` 的 `RenderThread`；
- **Java**：`FATAL EXCEPTION: AsyncTask #4`，`Can't create handler inside thread ... that has not called Looper.prepare()`，栈顶是 `AssistManager.<init>`。

它们看着都像“图形栈还没稳”，其实是两个互不相干的 bug。最容易让人并案的是 16:14 那次：先有 SystemUI 的 native SEGV，重启后 3.5 秒又爆出 Java FATAL。但如果只盯着“SystemUI 又崩了”，就会把它当成 SEGV 的余震。当天下午 `vp-1280x720` 和 `asgfix-1280` 两轮里，**没有前置 SEGV**，SystemUI 照样 FATAL。所以第一条纪律：tombstone 和 Java 栈分开归档，分开治。

## 十七、`/dev/dri/renderD128` 上的“代码”，其实是个指针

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

## 十八、Handler 的“一分钟后”：不是定时器，是导航栏没开

Java 这具是另一个故事。`StatusBar.startActivityDismissingKeyguard()` 构造了一个 Runnable，`executeRunnableDismissingKeyguard()` 用 `AsyncTask.execute()` 把它丢到没有 Looper 的线程；Runnable 第一行 `mAssistManagerLazy.get().hideAssist()` 是进程里**首次**构造 `AssistManager`，而它的构造函数里 `new AssistDisclosure(context, new Handler())` 要求当前线程有 Looper——于是 `RuntimeException`，SystemUI 被 kill。

根子在 AOSP 版本：`android-12.0.0_r34` 还没有 12L 的 `c1858ca`（《Change AssistManger to use dagger's @Main Handler》，Bug 206105669）。上游把它改成注入 `@Main Handler uiHandler`，再传给 `AssistDisclosure`。我们照上游改了 `AssistManager`；另外在 lambda 里加了一层保险——不在主线程时 `mHandler.post(() -> mAssistManagerLazy.get().hideAssist())`，让首次构造一定发生在主线程（12.0 还留着 12L 已删的 `mOrbController`）。验证版 APK 里再加一条 `Log.w("SysUIJavaFix", … new Throwable("caller"))`，用来抓触发者。

最容易被误读的是它的时间：“到桌面 1–2 分钟后必现”，像个定时器。实际是本镜像的 framework-res 里 `config_showNavigationBar=false`：没有导航栏，`NavigationBarController.createNavigationBar()` 直接返回，AOSP 12 开机唯一会在主线程预热 `AssistManager` 的 `NavigationBar.addNavigationBar()` 不执行，`AssistManager` 就一直是个未实例化的 Dagger Lazy。直到**第一次由 SystemUI 代发 Activity 的用户操作**——长按 QS 磁贴、通知栏空态的“管理通知”、音量面板的齿轮——才第一次走到这个 lambda。

新日志给了实锤：18:30:29 起的一轮里出现 **5 次** `SysUIJavaFix: startActivityDismissingKeyguard`，调用栈来自 `StatusBar.lambda$postStartActivityDismissingKeyguard$29(StatusBar.java:3378)` ← `Handler.handleCallback`（主线程），第一个 Intent 是 `android.settings.panel.action.INTERNET_CONNECTIVITY`——Quick Settings 的 Internet 面板被点开了。它当然不是定时器，是人的手指。

新的 `SystemUI.apk`（`65F513AA…`，17,562,173 字节）进 `system_ext.img`（`A92AA6CB…`），`sysui-1280` 空载轮里 5 次真实触发：**FATAL EXCEPTION 0、Fatal signal 11 0**，SystemUI 的 pid 2374 一直活到日志结束（18:34:36，约 6 分钟）。这轮 harness 在 18:33 传输中断、没写 summary，上面这些是从 `serial-hvc1.log` 手工核出来的；所以结论是“首次上机通过”，还欠 1–2 轮 1280/1600 复验。补丁也收进了 windydroid 的 `patches/`（`027ac7a`）。

## 十九、缩放：一根从来没人发的消息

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

## 二十、多分辨率：数值先对上，密度还没生效

多分辨率的坑更像对账，由 `ff0addd` 收掉一部分：

- `Resolution::validate` 与 `Resolution::clamped` 共用一组常量（320..3840 × 320..2160、dpi 120..640），`--gpu`、`multi-touch`、cmdline 三处消费者用同一个 clamp 结果。之前 validate 的最小高度是 320，clamp 却是 240，还没有上限。
- host 开始多发一个 `androidboot.easydisplaydpi=<dpi>`。但 **dpi 目前仍然不改 UI 密度**：HWC 只把 `xdpi/ydpi` 写进模式元数据，SurfaceFlinger 的逻辑密度看的是 `qemu.sf.lcd_density`，没有则回退 `ro.sf.lcd_density=320`。vendor 的 early-init 还没有 `setprop qemu.sf.lcd_density ${ro.boot.easydisplaydpi}`，所以现行镜像不会消费这个参数。
- guest 的 HWC 把刷新率硬编码成 **160Hz**，`hwservicemanager.external.displays` 的第 5 个整数被忽略，host 的 `refresh-rate=60` 到不了它那里；160Hz 的 VSYNC 让合成白跑 2.67 倍。
- 实测里 1600×900 到过 Lawnchair focus，1024×576 的 `GC:createDisplay id=0 1024x576 dpi=160/160 rate=160` 也对，但后者还没在空载下到过桌面；而且已有实测 cmdline 全被 harness 写死成 160 dpi，`dpi≠160` 的路径从未上过 VM。

## 二十一、2048 MiB：没有 OOM，也没有定论

低内存这一节的结论是：**“2048 不稳”没有证据表明是内存不够。** 12 月 25 日唯一完整到 Launcher 的 2048 样本（硬件 Vulkan 路线）里，home 时 balloon stats 是 `available 1262 MiB / total 1968 MiB`、`disk_caches 433 MiB`、`swap_in=swap_out=0`；整份日志里 `Out of memory`、`oom-kill`、`lowmemorykiller: Kill`、`page allocation failure` 都是 0。同轮却有 9 次 `Fatal signal 11`，和 4096 参考跑的 11 次是同一批签名——旧的“不稳”其实是 Vulkan 路线的 SEGV 账。

但也不能宣布 2048 稳定：当前默认（host ANGLE + blit）下它还没有样本，默认仍是 3072。`64fc5ad` 加的是一个 opt-in 的 `EASYDROID_CROSVM_INIT_MEM_MB`：设了就多传 `--init-mem`，开机时让 balloon 预先充气（上限 − init-mem），guest 眼里是 2048，够用时 host 不必驻留那么多页，不够时 guest 可以再 deflate 回 `-m` 上限。WHPX 的 balloon 是真能还内存的（`WHvUnmapGpaRange` + `OfferVirtualMemory`）；此前 `balloon_actual` 一直是 0，说明还没人去 inflate 它。这条路径**未上机，默认不传**。

至于 zram：别开。5.10 guest 上一开 swap 就 `Kernel panic ... RIP: do_swap_page`，`swapon_all` 早已删掉；`fstab.ranchu` 里那行 swap 还在，只是没人调用它。

## 二十二、goldfish → Cuttlefish：只走完阶段 1

设备树那边是另一场长跑。`windydroid` 的 `feat/cuttlefish-rebase`（worktree `D:\windydroid-cf`，`c18eaa1`）把产品继承从 `sdk_phone64_x86_64.mk` 换成 `aosp_cf.mk`，BoardConfig 换成 `vsoc_x86_64/BoardConfig.mk`；删掉 goldfish 那套 allocator/mapper/ro.hardware 拼装，但**保留** goldfish-opengl 的改写——cuttlefish 的 `device.mk` 也把它加进 `PRODUCT_SOONG_NAMESPACES`，`hwcomposer.ranchu` 还得靠它。换基之后是另一套世界：u-boot 当 BIOS、boot header v4、vendor_boot、AVB=true、userdata 从 550 MiB 变 6 GiB、super 从 4 GiB 变 7 GiB，再加 composite 盘、vsock 和 bootconfig。

完整的面还没铺开：只在一个临时设备目录里把产品名改成 `easydroid_cfstage1_x86_64` 做了次 **dry lunch**（`LUNCH=0`）。结果是 x86_64 + x86、boot header 4、`BOARD_AVB_ENABLE=true`、super `7516192768`、userdata `6442450944`、u-boot.rom 生效，`PRODUCT_PACKAGES` 883 个 = aosp_cf 的 881 + Lawnchair + 权限 xml。**没有整编、没有镜像、没有上机，main 也没有合并。**

顺带戳破一个旧泡泡：`PRODUCT_PACKAGES := $(filter-out …)` 对继承来的包**完全无效**。AOSP 12 的 `inherit-product` 只是往变量里塞 `@inherit:` 占位符，真正展开要等所有产品 makefile 读完；`filter-out` 当时只能看见本文件里的字面量。所以 `Browser2`、`Calendar`、`Launcher3QuickStep` 这些其实一直都在，旧产品也一样——“精简”从来没有真的发生。修法（Soong `overrides`、改父产品 makefile、或给 build/make 加 `PRODUCT_PACKAGES_REMOVE`）这次都没做。

阶段 2 的硬骨头在 Windows 启动器：它现在还是 goldfish 布局（`-b` 裸分区、`-p` cmdline、`kernel-ranchu`），要适配 u-boot、composite 盘、AVB/vbmeta、vsock 和 bootconfig，换基后的镜像才谈得上开机。

## 二十三、还没结的账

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

## 二十四、证据比共识重要

回头看，这一天修好的东西没有一样是“新增功能”：一行 `memcpy` 多读了 52–360 个字节，一个 `Handler` 在错误的线程里 `new` 了出来，一条 window message 从来没人发。它们都长得像“系统界面又崩了”，但真正让人找到它们的，是 tombstone 里的寄存器、反汇编里的 `0x86e`、`serial-hvc1.log` 里的 `SysUIJavaFix` 行、以及 sha256 和 commit。

这一天也是多智能体协作的一天：ring、SystemUI Java、缩放、低内存、多分辨率、设备树分别由不同的 agent 在跑。分工的价值不只是快，而是每条线都得把结论钉在可复查的证据上。最危险的也不是哪个 agent 犯错，而是大家共享一个没被验证的假设——“都是 ASG ring”“Java 崩溃是 SEGV 的余震”。把假设写成一句能被 grep、反汇编或一行日志推翻的话，才是协作真正的接口。

下一记，希望是“声音有了，1024×576 到桌面了”。

---

*EasyDroid 是宿主侧（Windows 桌面模拟器），WindyDroid 是系统侧（AOSP 设备树与镜像）。本文只写当天证据支持的部分；仍在验证的均已标注。*


---

> 12 月 26 日晚上，EasyDroid 已经能在 crosvm + WHPX 上把 AOSP 12 开进桌面（见《「什么都没改，怎么又崩了？」》和更早的长文）。12 月 27 日一整天，修的其实是「看起来能用」到「真的能用」之间的三件事：一个白屏的独立窗口、一只被全局钩子吞掉的鼠标，和一条惹祸的 F1。没有一件是新增功能。

## 二十五、独立模拟器窗口：它从出生起就是 about:blank

独立模拟器窗口（`emulator.html`）打开后一直是白屏：没有工具栏、没有「按键映射」按钮，更别提 Android 画面。之前的几轮都在查「crosvm 子窗口怎么嵌进 Tauri」「pid 是不是筛错了」「z-order 有没有盖住」——方向全错在页面之外。

最后用 WebView2 的 CDP 远程调试端口（9222）看到了现场：目标列表里这个窗口的标题和 URL 都是 `about:blank`，`Page.navigate` 也超时。它不是「内容没渲染」，是**页面从来没加载过**。

对照一直正常的 overlay 和 panel 两个窗口，差别只有创建时机：它们是在 `lib.rs` 的 `setup` 里启动时就建好（隐藏），而 emulator 是在 `open_emulator_window` 命令里调用 `WebviewWindowBuilder::build()` 时现建的。在这个 Tauri 2.12 + WebView2 的构建里，后者拿到的 webview 就是停在 `about:blank`。

修法（commit `cb99bf1`）分三块：

- `lib.rs` 的 setup 里就把 `emulator` 窗口建好，`visible(false)` 藏着，加载 `emulator.html`；
- `open_emulator_window` 发现窗口已存在时，`show()` + `set_focus()`，再 `emit_to("emulator", "emulator-show", ())`，让页面重新走一遍启动流程；
- 页面监听 `emulator-show`，重置 `booting`/`percent`、重绘、`embedEmulator()`、`pollBoot()`；并且 `pollBoot` 一旦看到 `progress.running && !embedded`，就再 `await embedEmulator()`。

第三条里的时序坑是：页面在 app 启动时就加载了，那时 crosvm 窗口还不存在，第一次 embed 当然找不到它；要等 VM 真正跑起来再嵌一次。

12:34 起的那轮真机验证对上了：CDP 目标列表里出现 `EasyDroid 模拟器 | http://tauri.localhost/emulator.html`；窗口先显示启动进度页和工具栏（返回 / 主页 / 多任务 / 按键映射 / 适配窗口 / 弹出到桌面 / 停止）；12:37:28 打印 `dnsok`（boot 约 135 秒）后，画面变成 Android 桌面，crosvm 已经嵌进去；点「按键映射」打开「EasyDroid 按键方案」，显示「当前方案有 3 个按键」；点工具栏的「返回」，`dumpsys` 的焦点从 `com.android.settings` 回到 `app.lawnchair`——走 adb 的注入是通的。

两个尾巴：面板上的「adb 未连接，按键暂时不会生效」是 app 启动时存下的旧环境快照，实际已经连上，这是文案 bug；还有，用系统键盘发 Esc / F1 走 LL 钩子的那条路，当时**没通**。后者引出第三节。

## 二十六、鼠标「像失灵了一样」：一个写死的 true

症状是鼠标「像失灵了一样」：根因是全局低级鼠标钩子（`WH_MOUSE_LL`）。启动模拟器时 `CompiledScheme::from_config(&config.key_map, true, surface)` 的第二个参数是 `capture_mouse`，被硬编码成了 `true`。只要方案里带瞄准 / 开火绑定，右键就会吞掉全系统的鼠标事件，连别的窗口也一起遭殃。

修法（commit `8bc16c6`）只有一行：`true` 改成 `false`。全局鼠标捕获钩子不武装了。

值得记一笔：钩子本身是为「在模拟器里玩游戏要用鼠标瞄准」做的，功能出发点没错，错在把「模拟器窗口里的相对鼠标捕获」做成了「全系统捕获」。全局输入钩子这种东西，默认值应该永远是关，由用户在一个看得见的开关上打开；一行 `true` 能让整台电脑的鼠标像坏掉一样，代价比功能本身大。

## 二十七、键盘 LL 钩子：证明它活着，然后看着 VM 退场

「键盘映射还是没成」。为了分清是钩子没装上、按键没进来，还是注入没成功，我在热键线程和注入线程临时加了几行文件日志（`D:\EasyDroidData\logs\hook-debug.log`）。日志长这样：

```
install keyboard=36607ff mouse=4a50eed err=0
hook vk=27 name=Escape bound=true capturing=false
inject ok=true
hook vk=112 name=F1 bound=true capturing=false
inject ok=false
```

`SetWindowsHookEx` 返回了非零句柄，`err=0`；每次按下都能进 `keyboard_proc`；`vk=112` 的 F1 被认成 `bound=true`；Escape 的 `inject ok=true`，F1 的 `inject ok=false`。也就是说：**钩子装上了，键进来了，方案也认出来了，卡住的是后面的注入**。默认方案里 F1 绑的是 Home；开机完成前 adb 还没上线，`inject ok=false` 是必然的。

真正麻烦的是开机之后的测试。12:58 起的一轮：

- 13:01:01.480，串口打出 `EASYDROID dnsok=1`，开机完成；
- 13:01:03.311 和 .315，crosvm 的 `main_syslog.log` 连续两条：

```
ERROR gpu_display::gpu_display_win::keyboard_input_manager] Unhandled scancode while handling key event.
```

- 13:01:06.917 起，broker 开始 `Forcibly closing child (type: ...)`；13:01:10.412 报：

```
Broker encountered an error: exit code: -528481420 = 0xe0800374
exiting with error -528481420: exit code: -528481420 = 0xe0800374

Caused by:
    main exited, but a child exited with an error.
```

按 26 日那份交接的解码，`0xe0800374` 是 ProcessType Main + NTSTATUS `0xC0000374`（`HEAP_CORRUPTION`，堆损坏）。VM 从 `dnsok` 到退出只隔了 9 秒。

把这条线索和今天的「偶发早退」摆在一起：09:59（约 140 秒）、10:31（约 184 秒）、11:26（111 秒）、12:13（约 122 秒）四轮启动都没看到 `dnsok`，其中 09:59 那轮的退出码也是 `0xe0800374`，其余三轮是 `0xe0800005`。**但翻遍这几次早退的 syslog，没有一条 `Unhandled scancode`。**

反过来，12:34 那轮也出现过 4 条 `Unhandled scancode`（12:38:44 两条、12:39:51 两条），VM 却一直跑到 12:44 日志停止，broker 没有报错。

所以目前只能说到这个份上：**按 F1 的那几秒里 crosvm 吐出 `Unhandled scancode`，随后 broker 收尸退出，这个时间相关性很强；但它是「偶发早退」的根因还是诱因之一，还没有证据闭环**，更没法解释 12:34 那轮为什么没事。还有一个没想通的点：按钩子的逻辑，绑定键被处理后 `return 1`，本该被吞掉，那 crosvm 的键盘管理器为什么还会收到未处理的扫描码？要么报错的另有其键，要么链路上还有没看到的入口。稳定性修复仍在进行，这里不宣布修好。

## 二十八、上午：冒烟工具、镜像和三次白干的 smali

窗口和钩子是下午的戏。上午的活更像「先把尺子造出来」：

- **`easydroid-smoke`**（`8aba84d`）。一个命令行冒烟工具，用和桌面 App 完全相同的 `build_crosvm_launch_spec` 启动 crosvm，等串口里的 `EASYDROID dnsok=`，然后用 adb 跑一轮检查、写 JSON 报告。检查有开机、adb、native bridge、launcher 焦点、包数量、Settings 往返、HOME、crash buffer、tombstone、dmesg、crosvm 存活、`device lost`、`AudioOut` 采样率，以及可选的 APK 安装 / 启动 / 不崩和 soak；不传 APK 的基线是 15 项。它成了这一天所有改动的裁判：09:56 14/14、11:04 16/16、11:32 15/15（boot 144 秒）；11:56 那次 13/15 卡在 `launcher_focus`，查下来是刚开机时焦点查询的时序抖动，给焦点检查加了重试（`594b777`）后 12:00 回到 15/15，11:53–12:00 的三轮 boot 是 134–135 秒。
- **ARM 转译镜像**。默认的 `images-houdini-1280` 和 libndk 的 `images-mini160` 两套；`armTranslation` 可选 `houdini`（默认）或 `ndk`。ndk 那套原来缺 23+23 个 `libndk_translation_proxy_*` / `exec_region` 文件，补上之后仍崩在 `AppProcessPostInit → pthread_exit → __cxa_thread_finalize`；houdini 那套确认了 Java 加载器真的调进了 `libhoudini.so`，然后游戏在 Houdini 的致命处理里故意写 `0xdead0000` 触发 trap，以 `Fatal ID 0x1901d1`、`SIGABRT` 收场。连「Houdini 确实被调用了」都只是说明加载路径到了它，不是说明 ARM 能跑；割绳子和昨天一样，还是崩。更糟的是 tombstone 是 0 字节，first fault 压根没落盘。
- **Lawnchair 的 QuickStep 弹窗**。根因不是 AOSP 的警告，是 Lawnchair 12.1 α4 自己只支持 API 32，guest 是 API 31，`compatible=false` 于是弹「Incompatible System Integration」，顺带让 `TouchInteractionService.onBind()` 返回 null。三次 smali 补丁：强行 `recentsEnabled=true` → `InflateException`；改名 + 弹窗 no-op → `NoSuchFieldError`；精简版 NPE 守卫 + no-op → `IncompatibleClassChangeError`。全部真机失败、全部回滚，现在镜像是原版 APK。结论是要去找 API 32 的 Lawnchair，或者从 AOSP 源码重建，别再用 `qs-work` 里那些 APK。
- **48 kHz 音频**。vendor policy 的 primary output `samplingRates` 从 44100 改成 48000，写回镜像；11:20 那轮冒烟的 `audio_output_48000` 通过。但这只证明输出线程的采样率是 48 kHz——铃声、通知这些非媒体流是否真的响，延迟有没有改善，还没有人耳验证和实测数字。
- **开机提速**。把 `easydroid-reinput.sh` 里的固定 `sleep` 换成有界轮询，稳态开机从 148–151 秒降到 134–144 秒；冷首启的 281 秒是另一回事（zygote 首次校验），没动。

还有一件事只有设计没有代码：**安装器**。自带 crosvm 运行时（约 34 MB）；8.17 GB 的 AOSP 镜像不随包，按 `windyaosp` 的 `manifest.json` 逐文件校验 size + sha256、缺啥下啥、支持续传；`userdata.img` 已存在就不覆盖。下载器和 NSIS 钩子还没写。

## 二十九、下午：还在做，先别算完成

写到这儿的时候，下面这些恰好都在进行中，**没有任何一项有最终验证结果**：MuMu 风格的窗口重做（键位映射浮层和日志按钮直接放进窗口，不再单开窗口）、分辨率自定义、弹出到桌面的修复、多任务按钮、用两个 APK 做冒烟（割绳子 `gsz1_913230.apk`、蔚蓝档案 `BlueArchive.apk`），以及安装器。相关代码有些已经躺在工作区里，但改动不等于交付；等测试跑完、结果落盘再写。

回头看一眼时间：11:00、12:00、13:00，再到下午，deadline 一个接一个。Lawnchair 补丁打了三次，键盘映射返工两轮，模拟器窗口修完嵌入又修白屏；窗口和鼠标这两件最后能拿出来的是两个 commit：一个把窗口挪到 setup 里创建，一个把 `true` 改成 `false`。教训很朴素：**「已提交」「能编译」「有截图」都不是「能用」；猜测写成结论，下一轮就要花更多时间返工。** 待验证的写待验证，没做成的写没做成。

## 三十、没做成的部分 / 下一步

- 键盘 LL 钩子的 Esc / F1 注入**仍未验证通过**：`inject ok=false`，且 F1 之后出现 scancode 与 VM 退出；为什么被吞的键还能让 crosvm 报错没查清，稳定性修复进行中。
- 「偶发早退」没修。111、122、140、184 秒这四次里没有 scancode，12:34 有 scancode 却没退出；不能宣布 F1 是根因。
- 割绳子 / ARM 应用仍崩（Houdini `Fatal ID 0x1901d1`；ndk `AppProcessPostInit`），tombstone 0 字节导致 first fault 缺失；下一步要么修 tombstoned 落盘、实时抓 crash buffer，要么换 Android 12 匹配的 Houdini / NDK runtime 做对照。
- Lawnchair QuickStep 弹窗未修，三次 smali 全失败，需要 API 32 的 Lawnchair 或从 AOSP 源码重建。
- 48 kHz 音频只过了冒烟里的输出线程检查，人耳验证和延迟测量都欠着。
- 竖屏的宿主窗口跟随仍未实现（crosvm 的显示尺寸启动时就定了，上一轮已经撤掉旋转按钮）。
- 下午的窗口重做、分辨率自定义、弹出到桌面、多任务按钮、两个 APK 的冒烟、安装器：进行中，无最终结果。

| 项 | 截至 2026-12-27 下午 |
| --- | --- |
| 独立模拟器窗口白屏 | 根因已证，`cb99bf1`；工具栏、桌面、按键方案面板、返回按钮实测通过 |
| 鼠标全局捕获 | `8bc16c6`，`capture_mouse=false`；窗口内捕获方案待重做 |
| 键盘 LL 钩子 | 钩子已装、F1 `bound=true`、`inject ok=false`；Esc / F1 路径未通过 |
| F1 / scancode / VM 退出 | 一轮强相关，非铁证；早退未修 |
| ARM 应用 | 仍崩，Houdini Fatal ID `0x1901d1` |
| Lawnchair QuickStep | α4 需 API 32；三次 smali 全部失败并回滚 |
| 48 kHz 音频 | policy 已改，冒烟 PASS；人耳 / 延迟待验 |
| 开机 | 134–144 秒（改脚本前 148–151 秒）；冷首启 281 秒 |
| 下午那批 UI / APK / 安装器 | 进行中，无最终结果 |

---

*EasyDroid 是宿主侧（Windows 桌面模拟器），WindyDroid 是系统侧（AOSP 设备树与镜像）。本文只写当天证据支持的部分；仍在验证的均已标注。*

---

### 14:10 更新：崩溃根因是 gfxstream 的 host GL 并发，不是 F1

下午把那次 `0xC0000374` 的 minidump 符号化之后，结论改了：crosvm 的 Main 进程是原生堆损坏崩溃，崩溃线程是 gfxstream 的 RenderThread，栈在 `releaseGlContext → eglMakeCurrent(NULL) → flush() → ANGLE`；之前几份 dump 分别落在 `glBlitFramebuffer` 之后、`TransferRead → glReadPixels`（**没有持有** `hostGlCommandMutex`）等不同位置。F1 的两条 `Unhandled scancode` 只是另一个线程在崩溃之后打的，和崩溃无关。

给 `virtio_gpu_frontend.cpp` 的 `transferReadIov` / `transferWriteIov` 入口加上 `hostGlCommandMutex`（递归锁，11 行），增量编译 49 秒出新 `gfxstream_backend.dll`（sha256 `AF326910…`）。之后 `easydroid-smoke --timeout 420 --soak 60` **18/18 PASS**（含 settings_roundtrip、home_key、soak_alive）；带 `gsz1_913230.apk` 的那轮 18/21，crosvm 与 soak 全活，3 个 FAIL 是 guest 侧的 Lawnchair `Application Error` 弹窗——不是 host 崩。基线崩率约 6/21，两轮干净只能算中等偏强信号，不是统计证明。

同一时段还做了：模拟器窗口重做成 MuMu 风格深色顶栏，按键映射和启动日志都收进模拟器窗口内（不再弹独立小窗）；「弹出到桌面」改成 `SetParent(NULL)` + 恢复 `WS_CAPTION` + `SWP_FRAMECHANGED`（真机 EnumWindows 验证 `parent=0`、`style=0x96CF0000`）；分辨率设置加了 1366×768 / 1440×900 / 2560×1440 三个预设和 320–3840 × 320–2160 的自定义宽高；`EasyDroid_0.2.0-alpha_x64-setup.exe`（321 MiB）已打包。

仍然没解决的：**多任务按钮**（`KEYCODE_APP_SWITCH` 之后屏幕还是设置页，recents 属于 QuickStep，被 Lawnchair 的 API 32 不兼容拖死）；**Lawnchair 独立版本**没有做；**ARM 应用**依旧崩在 houdini（`0x1901d1`），**x86_32** 仍缺 32 位 ABI；**蔚蓝档案**在稳定性修复后没来得及重跑；MuMu 那种画布拖点按的键位编辑器只做到一半、编译不过被回退，现在是列表式编辑器。

---

## 三十一、Cuttlefish 迁移与 A17 / Flounder bring-up（12 月 26 日 ～ 2027-01-02）

### 31.1 阶段 1：dry lunch（12 月 26 日）

`windydroid` 的 `feat/cuttlefish-rebase`（worktree `D:\windydroid-cf`，`c18eaa1`）
把产品继承从 `sdk_phone64_x86_64.mk` 换成 `aosp_cf.mk`、BoardConfig 换成
`vsoc_x86_64/BoardConfig.mk`；删 goldfish 的 allocator/mapper/ro.hardware 拼装，
但**保留** goldfish-opengl 改写（cuttlefish 的 `device.mk` 也把它加进
`PRODUCT_SOONG_NAMESPACES`，`hwcomposer.ranchu` 还得靠它）。
换基后是另一套世界：u-boot 当 BIOS、boot header v4、vendor_boot、AVB=true、
userdata 550 MiB → 6 GiB、super 4 GiB → 7 GiB，再加 composite 盘、vsock、bootconfig。

临时产品 `easydroid_cfstage1_x86_64` 做了一次 dry lunch（`LUNCH=0`）：
x86_64 + x86、boot header 4、`BOARD_AVB_ENABLE=true`、super `7516192768`、
userdata `6442450944`、u-boot.rom 生效，`PRODUCT_PACKAGES` 883 个 =
aosp_cf 881 + Lawnchair + 权限 xml。**没有整编、没有镜像、没有上机、main 未合并。**

顺带戳破旧泡泡：`PRODUCT_PACKAGES := $(filter-out …)` 对继承来的包**完全无效**——
AOSP 12 `inherit-product` 只塞 `@inherit:` 占位符，展开要等所有产品 makefile 读完，
`filter-out` 当时只看得见本文件字面量。所以 `Browser2`、`Calendar`、
`Launcher3QuickStep` 其实一直在，旧产品的「精简」从未真正发生。
阶段 2 的硬骨头在 Windows 启动器：还是 goldfish 布局（`-b` 裸分区、`-p` cmdline、
`kernel-ranchu`），要适配 u-boot、composite 盘、AVB/vbmeta、vsock、bootconfig。

### 31.2 A17 全量构建与提前组件预验证（2027-01-01）

[Flounder](https://github.com/Windy-Studio-Dev/Flounder) 继承 AOSP 17（Baklava，
`CP2A.260605.016`）+ Cuttlefish `vsoc_x86_64`，不含闭源 blob，转译层转开源
Digitalis（Berberis）。2027-01-01 21:34–21:53，远端 `root@100.102.154.42`
完成全量构建，产出 28 个 img：`super.img`（1,730,126,776 B，
sha256 `5b20dcd9…`）、`boot.img`、`init_boot.img`、`vendor_boot.img`、
`vbmeta×4`、`userdata.img`（sparse 8GB）、`ramdisk.img`、`vendor_ramdisk.img`（LZ4）、
`vendor-bootconfig.img`（`androidboot.hardware=cutf_cvm`）等。
fstab 为 `fstab.cf.ext4.hctr2`，系统分区 EROFS。

A17 尚未就绪时，用本地 `kernel-6.12`（6.12.74-android16-6-g3ec022196c4e GKI，
sha256 前缀 `b28decce…`，**与 A17 编出的 kernel 完全一致**）在 Linux/A12/A34 guest
上把组件逐个打通：

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| Android audio HAL（HIDL 6.0 + FMQ） | ✅ | 72000 字节写入 rc=0，指向 Realtek 扬声器 |
| hwbinder（hwservicemanager + HAL 双进程） | ✅ | 注册/发现成功 |
| virtio-gpu → DRM scanout | ✅ | 屏幕目视确认彩条+文字 |
| GLES → libEGL_emulation → gfxstream → ANGLE(NVIDIA) | ✅ | 回读 R=64/G=127/B=191 |
| Vulkan → vulkan.ranchu → VkEmulation → GTX 1060 | ✅ | 同一回读值 |
| GLES 压力 600 帧（旋转三角形） | ✅ | 0 错误 0 失配，217 μs/帧 |
| Vulkan 压力 50 帧（节流） | ✅ | 0 失配，2.6 ms/帧 |
| Vulkan 压力 300 帧 | ❌ | 宿主 ring 失步（`implausible header`、EXECBUFFER 空转），已排除节流/map 循环/传输方式 |
| 网络 slirp | ✅ | DHCP 10.0.2.4 → ping 10.0.2.2 零丢包（先 insmod failover/net_failover 再 virtio_net） |
| 输入 virtio_input | ✅ | 键盘/鼠标/多点触控 5 个 event 枚举 |
| 电池 goldfish_battery + `--battery type=goldfish` | ✅ | AC + 50% |
| A32/A34 服务链 | ✅ | hwservicemanager / servicemanager(AIDL) / minigbm allocator / surfaceflinger 存活，`dumpsys -l` AIDL 往返通 |
| composer@2.3-service（A12） | ❌ | rc=1，GET_CAPS(0x49) ENOSYS 已 shim 模拟仍死；A12 libdrm 对 6.12 ioctl 表错位，A17 用 cuttlefish 原生 composer，大概率不受影响 |

**顺带修掉两处 gfxstream 真 bug**（`D:\gfxstream-upstream`，约 40 行，待提交）：
① `host/vulkan/vk_decoder_global_state.cpp` 的
`on_vkGetMemoryHostAddressInfoGOOGLE` 只回填 `pHostmemId`、不填 `pSize/pAddress`
→ guest blob size=0 → ENOSPC，已补全；
② `host/common/external_object_manager.cpp` 的 `removeMapping` / `removeBlobDescriptorInfo`
按 `(ctxId, blobId)` 查找，但 blob 注册在 ASG ctx=1、CREATE_BLOB 在 ctx=4 → 查不到，
已加全局唯一 blob_id 兜底查找。

### 31.3 复合磁盘：从 `losetup` 失败到字节级哈希验证

最初 `mkdisk-a17b.sh` 用 `sudo losetup -f --show` + `${LOOP}p1…p8` 失败（分区节点未扫描），
脚本 CRLF 又导致 `a17-disk.img\r`，`set -e` 被管道吞掉，数据实际没写进去。
改为**不依赖分区节点、按扇区直接写**。随后发现两个决定性事实：

1. `BOARD_SUPER_PARTITION_SIZE = 8589934592`（8 GiB），GPT 里 super 必须是 8 GiB 而非 1.6 GiB；
2. `super.img` / `userdata.img` 是 **Android sparse 格式**（magic `0xED26FF3A`，
   chunk 头 `{u16 type; u16 rsvd; u32 chunk_sz; u32 total_sz}` = 12 B，
   展开 8 GiB 但实际数据仅 1.617 GiB），直接 `dd` 进分区必然无效。

写了 `sparse2disk.py` 跳过 `DONT_CARE` 空洞直写目标偏移（不产生 16 GiB 中间文件），
用远端 `simg2img` 展开的 `/tmp/super.raw` 逐 1 GiB 窗口交叉校验：

```text
本地 super 区 win0 3578316f694c4d191aed631416afd94189c6795ec2babb3f65c59976672dcf5f == 远端
本地 super 区 win1 37b7b3b36212351f07648e990c5914ade78a12a9673afbc39b878156ca7d8af2 == 远端
win2..7 == 49bc20df…（全零块）== 远端
```

GPT 分区名对齐官方 `android_composite_disk_config()`：
`boot_a / init_boot_a / vendor_boot_a / vbmeta_a / vbmeta_system_a /
vbmeta_system_dlkm_a / vbmeta_vendor_dlkm_a / misc / super / metadata / userdata`。
补 `boot_a`、`init_boot_a`、`vendor_boot_a` 的依据是 `avbtool info_image`：
`vbmeta.img` 里有 chain 描述符（boot/init_boot）与 `vendor_boot` 的 Hash 描述符。
各分区魔数逐一验证：`ANDROID!` / `VNDRBOOT` / `AVB0` / super `@+4096 = gDla` /
ext4 `ef53`。`initrd-a17.gz`（19,180,314 B）解析确认是两段 cpio 拼接
（init_boot generic ramdisk 37 项 + vendor_ramdisk 521 项），含 `system/bin/init`、
`first_stage_ramdisk/system/etc/fstab.cf.ext4.hctr2`、`default.prop`、`ueventd.rc`。

### 31.4 首次启动：MOVBE —— 一个 CPU 代差

带 `--serial type=file,path=...,console,earlycon` 的首次启动拿到决定性日志：

```text
[    1.755843] Run /init as init process
[    1.765776] traps: init[1] trap invalid opcode ip:... in libcrypto.so[f9bae,...]
[    1.774162] Kernel panic - not syncing: Attempted to kill init! exitcode=0x00000004
Code: ... <0f> 38 f1 4b 60 0f 38 f1 43 64 ...     ← movbe
```

`0f 38 f1` = **MOVBE**。反汇编 `libcrypto.so` 的 `0xf9bae`：
`movbe %ecx,0x60(%rbx)` 前无任何特性检测分支；`init` 有 **307 处 movbe**，
`libcrypto.so` **294 处**。且 `init` 里 `movbe=307`、`ymm=0`，
排除 `-march=haswell`，正是「MOVBE 有、AVX2 无」的 Silvermont 特征。

用最小静态 init 直接向 COM1 端口打印 CPUID 并试执行 MOVBE（不依赖 stdio / /dev 节点）实测：

```text
leaf1  eax=000306e4 ebx=00020800 ecx=ff9a2203 edx=1f8bfbff
       MOVBE(22)=0  AES(25)=1  SSE42(20)=1  POPCNT(23)=1
leaf7  ebx=00000283 (AVX2 b5=0 BMI1 b3=0 BMI2 b8=0)
MOVBE reg: *** SIGILL ***
MOVBE mem: *** SIGILL ***
```

**guest CPUID 是正确的（MOVBE=0），不是 crosvm 报告错了。**
曾在 `x86_64/src/cpuid.rs` 的 `adjust_cpuid` 加掩码，实测确认是空操作并已回退。
本机编译器对照实验给出最终答案：

```text
-march=x86-64    : movbe=disabled → mov + bswap
-march=ivybridge : movbe=disabled → mov + bswap     ← 宿主 Xeon E5-1650 v2
-march=slm       : movbe=ENABLED  → movbe 0f 38 f0  ← cuttlefish vsoc_x86_64 基线
-march=haswell   : movbe=ENABLED  → movbe
```

`device/google/cuttlefish/vsoc_x86_64/BoardConfig.mk` 写的是
`TARGET_ARCH_VARIANT := silvermont` → Soong 映射 `-march=slm` → 全局发射 MOVBE。
Silvermont（Atom）支持 MOVBE，**宿主 Ivy Bridge-EP 物理上没有 MOVBE**
（Haswell 才引入），WHPX 也不模拟 → #UD → init 死。

### 31.5 全量重编与 `-j48` 拖垮 WSL 的插曲（2027-01-02）

clang 不支持 `-mno-movbe`（`error: unknown argument`），于是把
`build/soong/cc/config/x86_64_device.go` 中 `silvermont` variant 的 cflags 改为
**`-march=core-avx-i`**（Ivy Bridge：AVX + AES-NI + SSE4.2 + POPCNT，无 MOVBE）——
比退回 `-march=x86-64`（仅 SSE2，丢 AES/AVX）性能更优，且只改一处映射，
variant 名保持 `silvermont` 不动。

07:58 启动 `lunch flounder_x86_64 trunk_staging userdebug && m -j48`：
08:58 完成 soong 分析，进入 ninja 编译，总 edge 约 23 万。

| 时间 | 进度 | 错误 |
| --- | --- | --- |
| 08:59 | 4%（10,693 / 232,024） | 0 |
| 10:18 | 27%（61,783 / 225,434） | 0 |
| 11:26 | 42%（94,196 / 221,826） | 0（3 处 `error:` 均为 Rust crate `thiserror` 名） |

11:26 后远端 WSL2（**Debian**，构建所在发行版）因 `-j48` 把 48 核 / 47G 内存 / swap 打满，
WSL 服务 RPC 超时（`Wsl/Service/WSAETIMEDOUT`、`0x80370102`），
跑在 WSL 内的 tailscaled 心跳也超时 → 远端节点 `offline`、SSH 中断。
但构建由 `setsid nohup` 在 Debian 内部启动，不依赖 Tailscale/SSH，仍在继续。
两个发行版（Debian = 构建、Ubuntu = 他人使用）均不可 terminate/shutdown；
可用 `\\wsl$\Debian\mnt\sdd\a17-rebuild.log` 的 9P 共享绕开 WSL 会话读进度。
**下次重编改 `-j32`。**

**ccache 真相**：查实 Soong 构建并未经过 ccache（`CCACHE_EXEC` / `USE_CCACHE` 均为空，
实际命令 `clang++ -c ...` 无 ccache 前缀，缓存统计构建前后完全不变）。
把 `max_size` 从 50G 调到 150G 对 Soong 无实际加速作用；
真正加速是**不动全局编译参数**（改一次 `-march` 就全量重编）与日常增量 `m <target>`。

### 31.6 待命链条与发布规划

`D:\crosvm-exp\flounder-a17\standby\` 已备好完整链条：`check-movbe.sh`（第一道闸门，
断言 `init`/`libcrypto` movbe 计数为 0）、`chunkdl.ps1`（参数化 8 路 Range 下载）、
`pack-a17.ps1`（拉产物、校 sha256）、`mkdisk-final.sh`（吃 AOSP 原名 img 生成 8 分区 GPT 盘）、
`run-a17-final.ps1`（crosvm/WHPX + gfxstream/vulkan，3 GiB / 4 vCPU）、
`assert-boot.ps1`（串口断言）、`upload-a17.ps1`（创建 release + 上传 +
**重新下载验证**，防 9 字节坏资产）。

规划发到 WindyDroid `a17-alpha-0.2.0`（承接 AOSP 12 的 `v0.1.0-alpha`），
精简资产 8 个：`super.img` + `boot`/`init_boot`/`vendor_boot` + 4×`vbmeta` +
`SHA256SUMS.txt`（约 1.8 GB）；16 GB 复合盘由用户本地合成。
构建完成后的顺序：movbe 闸门 → 合盘 → 首次启动 → first-stage EROFS mount →
second stage → services → SurfaceFlinger 出画面 → 在 A17 树重编 `tri_client`
跑旋转三角形 → 复验 Vulkan（再决定是否修 300 帧 ring 失步）→ 提交 gfxstream 两处修复
→ 决定是否把新 `crosvm.exe` / `gfxstream_backend.dll` 部署进 EasyDroid 运行时。

## 三十二、统一现状（截至 2027-01-02）

| 项 | AOSP 12（稳定） | A17 / Flounder（bring-up） |
| --- | --- | --- |
| 启动到桌面、真实画面 | ✅ Lawnchair 中文桌面，blit 路径 | 🔄 全量重编中（42%，0 错误） |
| 图形 / Vulkan | ✅ gfxstream + ANGLE `wsi=vk`；host GL 并发已修 18/18 PASS | ✅ 组件预验证全通；⚠️ Vulkan 300 帧 ring 失步待查 |
| 键鼠 / 音频 / 电池 | ✅（音频延迟偏大） | ✅ 组件预验证通过 |
| 窗口 / 多分辨率 / 内存存储 | ✅ resize 闭环、userdata 自动扩容、1–16 GiB 可调 | 待整机验证 |
| 稳定性 | ⚠️ Cromite `0xC0000409`、ARM 应用 Houdini `0x1901d1`、Lawnchair α4 QuickStep、竖屏不跟随 | 待整机验证 |
| 安装器 | 📐 设计完，下载器/NSIS 钩子未实现 | 同左，待 A17 镜像发布 |

## 三十三、贯穿全程的证据纪律

1. **把假设写成一句能被 grep、反汇编或一行日志推翻的话**——这是排障与多智能体协作真正的接口。
   「都是 ASG ring」「Java 崩溃是 SEGV 的余震」「F1 导致堆损坏」「MOVBE 是 CPUID 报告错了」
   全是被相关性误导的共享假设，逐个被寄存器、`[rsp+8]`、minidump 符号化、COM1 CPUID 实测推翻。
2. **现象分开归档**：native tombstone 与 Java 栈、WSL 会话超时与 Tailscale offline、
   CPUID 报告与指令是否真能执行——看起来同源的失败，往往互不相干。
3. **「已提交」「能编译」「state=uploaded」都不是「能用」**：要有真机画面、
   反汇编计数、下载复核，才算证据闭环。
4. **能编译 ≠ 会执行 / ≠ 被部署**：feature 被 `#[cfg]` 编译掉、`system.img` 从没更新、
   HWC 入口插桩证明从未建 layer、`WM_USER_HOST_VIEWPORT_CHANGE_INTERNAL` 从没人发。
5. **日志要打在返回处不是入口**；**一个变量一次改动**；**别顺手扩大排除范围**。
6. **硬件代差是硬约束**：Silvermont 的 `-march=slm` 在 Ivy Bridge 上不是性能损失而是 `#UD`。
7. **资源上限要留余量**：47G 内存配 `-j48` 会把宿主连 WSL 服务一起拖垮，
   连累同机其它服务；`-j32` 更稳。
