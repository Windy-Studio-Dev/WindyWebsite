---
title: "把 Android 12 塞进 crosvm：一次硬啃图形栈的历程"
date: 2026-12-12
description: "从 no suitable EGLConfig 到 BOOT_COMPLETED，记录 EasyDroid/WindyDroid 在 Windows + crosvm 上跑通 Android 图形栈的完整过程：goldfish pipe、virtio-gpu、ANGLE、HWC2、以及最后自编 gfxstream。"
tags: ["Android", "crosvm", "图形", "AOSP"]
category: blog
---

> 这篇文章记录的是 EasyDroid 与 WindyDroid 项目里最硬的一段：让 AOSP 12 在 **Windows + crosvm + WHPX** 上真正启动到 `BOOT_COMPLETED`，并且尽量用上硬件加速。
>
> 过程比预想的曲折得多，中间踩过的坑大多不是「配置错了」，而是**两套图形栈根本不在一个协议上**。

## 起点：为什么不用 QEMU

EasyDroid 原本以 QEMU 为主力。QEMU 能跑这套 AOSP 镜像，是因为它完整实现了 **goldfish 设备**：`/dev/goldfish_pipe`、`goldfish_address_space`、以及配套的 `qemu-props`。

但 QEMU 在 Windows 上的维护成本高，而且我们希望换到 **crosvm**——它更轻、更安全，也是 Cuttlefish（Google 官方的云端 Android）的默认 VMM。

于是问题来了：**crosvm 没有 goldfish pipe**。

## 第一幕：`no suitable EGLConfig found`

第一次用 crosvm 启动，SurfaceFlinger 直接崩：

```
F RenderEngine: no suitable EGLConfig found, giving up
```

这个错误后来跟了我们几十轮。它表面上是「EGL 找不到合适的配置」，实际含义是：**EGL 初始化整个失败了**。

AOSP 的 `libEGL_emulation` 是给 QEMU 用的，它要通过 `pipe:opengles` 这条 goldfish 通道和宿主通信。crosvm 没实现这条通道，于是握手失败、EGL 失败、SurfaceFlinger 起不来。

## 第二幕：与 pipe 协议的缠斗

我们试过很多办法让它走 `virtio-gpu-pipe`（goldfish 里为 virtio-gpu 准备的变体）。它确实能「通」一部分——但握手经常返回垃圾数据：

```
W HostConnection: Unrecognized GLES max version string in extensions: pipe:opengles
```

host 返回的「扩展字符串」竟然是 guest 自己刚写进去的 `pipe:opengles`。这说明**读写时序竞态**：guest 写完立刻读，host 还没处理。

根因很快定位到内核：

```
E surfaceflinger: VirtioGpuPipeStream: DRM_IOCTL_VIRTGPU_WAIT failed with 16 (Device or resource busy)
```

crosvm 从不让这个 command buffer 进入 idle 状态，于是每次 `VIRTGPU_WAIT` 都要**死等内核 15 秒超时**，然后失败。

更糟的是，这个等待不止一处：

1. `transferToHost` 的回绕处
2. `transferFromHost` 的**每次读响应**（也就是每帧！）
3. minigbm 的 flush 路径

三处都是 15 秒。表现就是系统每 15 秒卡一次，Watchdog 反复杀掉 SystemServer。

我们把三处全改成 **有界轮询**（`VIRTGPU_WAIT_NOWAIT` + 1ms sleep 循环，带超时）。EBUSY 从 35 次降到 0，`StartServices` 从 47 秒降到 3.4 秒。

**但 EGL 还是失败。** 因为这治的是「卡顿」，不是「协议不存在」。

## 第三幕：换栈——ANGLE + Vulkan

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

## 第四幕：HWC2 的连环塌方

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

最后用自定义的 `ro.hardware.hwc=guest` 做判别，才彻底修好。

## 第五幕：那些「不是图形」的图形问题

启动链路里还有一堆看起来无关、实际卡住启动的东西：

**`ro.sf.lcd_density` 没设置**

这个属性原本由 `qemu-props` 从 AVD 配置注入。crosvm 没有 goldfish pipe，所以永远注入不了。SurfaceFlinger 报：

```
E SurfaceFlinger: ro.sf.lcd_density must be defined as a build property
```

内置 `ro.sf.lcd_density=320` 后解决。

**sensors HAL 直接 abort**

`android.hardware.sensors@2.1-impl.ranchu` 的 `MultihalSensors` 构造函数里要打开 `/dev/goldfish_pipe`，失败就 `abort()`。SystemServer 卡在 `SystemSensorManager.nativeCreate` 被 Watchdog 杀。

把 `/vendor/etc/sensors/hals.conf` 置空，让 multihal 以零传感器启动，服务正常注册，SystemServer 不再被杀。

**minigbm allocator 的 SELinux 标签**

`android.hardware.graphics.allocator@4.0-service.minigbm` 起不来：

```
File ...allocator@4.0-service.minigbm (labeled vendor_file) has incorrect label or no domain transition
```

AOSP 的规则只匹配 `@4.0-service`，不匹配 `.minigbm` 后缀。补一条 `file_contexts` 规则，映射到 `hal_graphics_allocator_default_exec`。

## 第六幕：BOOT_COMPLETED

当以上全部到位后，日志里终于出现：

```
I ActivityManager: Posting BOOT_COMPLETED user #0
I ActivityManager: Finished processing BOOT_COMPLETED for u0
```

随后是各应用收到广播：

```
I ImsResolver: Received BOOT_COMPLETED
D AlertController: ...
D CellBroadcastReceiver: onReceive: BOOT_COMPLETED
```

Android 在 crosvm 上，**跑起来了**。

## 第七幕：自编 gfxstream

启动通了，但 Vulkan 还是 SwiftShader 软件实现。要硬件加速，就得让 guest 的 `vulkan.ranchu` 连上宿主 GPU。

问题是：crosvm 的 gfxstream 后端是 `libgfxstream_backend.dll`，模拟器自带的版本和我们 crosvm 的 rutabaga 版本对不上 API。

于是我们决定**自己编一个**：

- 用 **clang-cl**（而不是 MSVC 的 cl）——一次性消掉 VLA、语句表达式、`__typeof__`、`__atomic_*` 等所有 GNU 扩展问题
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

host 端 Vulkan 终于开了。

## 现在的状态

| 项 | 状态 |
| --- | --- |
| crosvm 下 `BOOT_COMPLETED` | ✅ |
| HWC2 GPU 合成（GuestComposer + DRM） | ✅ |
| 多分辨率（`hwservicemanager.external.displays`） | ✅ |
| ANGLE + OpenGL ES 3.1 | ✅ |
| Vulkan | SwiftShader（软件）；硬件 Vulkan 推进中 |
| KernelSU | ✅ 模块化，可 insmod/rmmod |
| GApps 安装器 | ✅ |

硬件 Vulkan 还差最后一步：guest 的 `libvulkan_enc` 依赖 `/dev/goldfish_address_space` 设备节点，目前还在验证。

## 一些体会

1. **「配置错」和「协议不存在」是两回事**。前 20 轮我们一直在调参数，实际上是在用一套 QEMU 专用的图形栈去连一个不实现它的 VMM。
2. **看源码比猜快**。`no suitable EGLConfig` 猜了几十轮，最后是 grep `VulkanStreamGuest` 的字符串才定位到根因。
3. **15 秒超时会伪装成任何问题**。它能让 sensors 看起来坏、让 SurfaceFlinger 看起来崩、让 Watchdog 看起来乱杀进程。
4. **自编组件是最后手段，但有时是唯一手段**。gfxstream 的 API 代差没有任何配置能绕过。

---

*EasyDroid 是宿主侧（Windows 桌面模拟器），WindyDroid 是系统侧（AOSP 设备树与镜像）。两者通过 GitHub Releases 交换镜像。*
