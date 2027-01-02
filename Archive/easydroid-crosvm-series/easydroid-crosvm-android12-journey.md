---
title: "Android 12 on crosvm：从 no suitable EGLConfig 到真实画面的完整手记"
date: 2026-12-25
description: "把 12 月的三篇调试记录合并重写：QEMU→crosvm→Cuttlefish、goldfish pipe、EGL、HWC2、VSYNC、内核 panic、自编 gfxstream、被静默吃掉的 GL 命令、72 小时黑屏、18 小时调通窗口；并续记到 12 月 27 日——卡顿、声音、存储自动扩容、adb 输入、独立模拟器窗口与安装器设计，以及仍未解决的崩溃。"
tags: ["Android", "crosvm", "AOSP", "gfxstream", "ANGLE", "图形", "调试"]
category: blog
---

> 这是一篇合并重写：把 2026-12-12《把 Android 12 塞进 crosvm》、12-13《黑屏七十二小时》、12-19《18 小时，从黑屏到「有窗口」》三篇按时间线整理成一篇完整记录。原文归档在本仓库 `Archive/easydroid-crosvm-series/`。
>
> 目标：在 **Windows + WHPX** 上用 **crosvm** 启动 Android 12（x86_64），GPU 走 **gfxstream**，窗口里显示真实画面。
>
> 这是一份排障流水账，不是教程。每一段结论都来自真实日志和可复现的改动；没做成的部分，也照实写。

## 前史：QEMU → crosvm → Cuttlefish

说起来，这个项目原本是想用 QEMU 的。但 QEMU 实在过于远古，不适合我们想做的事，于是转到了 crosvm；后来又切到 Cuttlefish 的路线。为了把这条路走通，苦战了好久——下面就是这场苦战的现场记录。

## 一、起点：为什么不用 QEMU

EasyDroid 原本以 QEMU 为主力。QEMU 能跑这套 AOSP 镜像，是因为它完整实现了 **goldfish 设备**：`/dev/goldfish_pipe`、`goldfish_address_space`、以及配套的 `qemu-props`。

但 QEMU 在 Windows 上的维护成本高，而且我们希望换到 **crosvm**——它更轻、更安全，也是 Cuttlefish（Google 官方的云端 Android）的默认 VMM。

于是问题来了：**crosvm 没有 goldfish pipe。**

## 二、第一幕：no suitable EGLConfig found

第一次用 crosvm 启动，SurfaceFlinger 直接崩：

```
F RenderEngine: no suitable EGLConfig found, giving up
```

这个错误后来跟了我们几十轮。它表面上是「EGL 找不到合适的配置」，实际含义是：**EGL 初始化整个失败了**。

AOSP 的 `libEGL_emulation` 是给 QEMU 用的，它要通过 `pipe:opengles` 这条 goldfish 通道和宿主通信。crosvm 没实现这条通道，于是握手失败、EGL 失败、SurfaceFlinger 起不来。

## 三、第二幕：与 pipe 协议缠斗，每 15 秒卡一次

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

## 四、第三幕：换栈——ANGLE + Vulkan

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

## 五、第四幕：HWC2 的连环塌方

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

## 六、第五幕：BOOT_COMPLETED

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

## 七、第六幕：自编 gfxstream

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

## 八、第七幕：黑屏七十二小时

> 系统起来了，屏幕还是黑的。
>
> 结论先说：黑屏不是「图形栈没通」，而是**四个彼此独立的 bug 叠在一起**，其中三个属于「代码看起来对、实际从未被执行」。

### 8.1 先承认一件事：我一开始判断错了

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

### 8.2 换方法：把每个入口都插桩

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

### 8.3 坑一：VSYNC 根本没有实现

顺着 `setVsyncEnabled` 往前查，发现 `GuestComposer` 里：

```bash
$ grep -rn "vsync\|VSYNC" GuestComposer.cpp GuestComposer.h DrmPresenter.cpp DrmPresenter.h
（空）
```

**一个 VSYNC 相关的字都没有。**

SurfaceFlinger 的合成节拍完全由 VSYNC 驱动：收到 VSYNC → 检查有没有需要重绘的 layer → `validateDisplay` → `presentDisplay`。没有 VSYNC，它就一直等。

于是补了一个 60Hz 的生成器（`std::this_thread::sleep_until`，每帧 16667 微秒，通过 `HWC2_PFN_VSYNC` 回调投递）。

### 8.4 坑二：参数顺序传反，60 次/秒的错误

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

### 8.5 坑三：`setPowerMode` 用 `Unsupported` 卡死了状态机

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

### 8.6 坑四：`getDisplayConnectionType` 是 HWC2.4 的 API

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

### 8.7 坑五：HWC 选错了实现

goldfish 提供几套 HWC 实现，选错会得到完全不同的行为：

| 实现 | 呈现方式 | 适用 |
|---|---|---|
| `hwcomposer.drm_minigbm` | 直接 DRM | 有真实 DRM 设备 |
| `GuestComposer`（`hwcomposer.ranchu`） | `DrmPresenter` → `drmModeSetCrtc` | Cuttlefish |
| `HostComposer` | gfxstream `HostConnection` over ASG | Android 模拟器原生路径 |

我先用了 `drm_minigbm`，得到 `getDisplayAttribute ... BadConfig`；换 `GuestComposer` 后 `BadConfig` 消失、窗口也出来了，看起来是对的——但它的呈现依赖 guest 内核发出 `SET_SCANOUT` / `RESOURCE_FLUSH`，而这两个命令**在 crosvm 日志里从来没出现过**。

换 `HostComposer` 后 `HostConnection` 建立成功，`ResourceCreate3d` 从 1 增加到 3，但 `presentDisplay` 依然是 0——因为 `HostComposer` 走的是 ASG 内部协议，不经过 HWC 的 present。

> 这三条路各修好了一部分，但没有一条单独走通。这是整件事最消耗时间的地方。

### 8.8 内核 panic 三连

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

### 8.9 窗口：三个独立的小 bug

**① 16 个黑色窗口。** crosvm 给每个 scanout 都建窗口，一次性弹出 16 个黑框。原因是窗口创建时就带了 `WS_VISIBLE`。

**② 窗口不显示。** 去掉 `WS_VISIBLE` 后变成 0 个窗口——因为 `WS_POPUP` 不带 `WS_VISIBLE` 就是隐藏的，而 crosvm 自己从不调用 `ShowWindow`。正解：在 `Surface::new` 里，当 `!display_params.hidden` 时显式 `window.show()`。

**③ 窗口是 1×1。** crosvm Windows 的窗口管理器原本是 `NoopWindowManager`，不做任何尺寸计算。换成真实实现后按显示器工作区等比缩放，窗口变成 `1280x720 @ (160,70)`。

### 8.10 网络：从「crosvm 不支持」到「自己补 slirp hostfwd」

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

## 九、第八幕：18 小时，从黑屏到「有窗口」

到 12 月 19 日，网络通了、HWC 也「看起来对了」，但窗口还是一张黑图。这一轮 18 小时排查，把「静默失败」一个个变成会说话的错误。

- crosvm（Rust，debug 构建）
- gfxstream host（MSVC 构建的 `gfxstream_backend.dll`）
- AOSP guest（x86_64，自定义产品）
- 启动参数（简化）：`--gpu "backend=gfxstream,egl=true,glx=false,gles=true,surfaceless=true,vulkan=false,displays=[[mode=windowed[1280,720],hidden=false,refresh-rate=60]]"`

### 9.1 先确认：到底在不在画

- `SurfaceFlinger is starting` 有；
- `presentDisplay called` 有（最多 70+ 次），但很多次是 `empty composition`；
- `glDrawArrays`、`glEGLImageTargetTexture2DOES`、`glBufferSubData` 这些 GL 调用在 host 侧能看到（说明命令流是通的）；
- host 的 `gpu cmd: ResourceFlush` 有 24 次——**guest 确实把帧 flush 到 host 了**。

所以不是「完全没画」。那就得往下钻。

### 9.2 那些「静默失败」：GL 命令被一点点吃掉

**`initGl` 在 FrameBuffer 初始化之前调用。** gfxstream 的 `render_thread.cpp` 在 `FrameBuffer` 异步初始化完成之前就调 `initGl`，结果 `m_glInfo` 从来没被创建 → **所有 GL 命令被静默丢弃**。把 `initGl` 挪到 `waitUntilInitialized()` 之后，GL 管线才通。

**flags 探针把流「撕碎」。** gfxstream 的 host 用一个探针来同步 guest 的 clientFlags（4 字节）。原来的实现只认得 renderControl 的 opcode；GL 命令（opcode 2048 起）全被当成垃圾逐字节丢掉 → 整条流被撕碎，后来出现 `opcode=1112014848`（= 50.0f）这种浮点垃圾包头。修法：只认 `firstWord==0 && secondWord 是合法 opcode`，否则不动。

**包头合法性 + 别要求 4 字节对齐。** 加了 header 校验：opcode 必须在 2048..4000 或 10000..10050，长度 8..1MB。但**一度顺手加了 `packetLen % 4 == 0`**，结果 `glEGLImageTargetTexture2DOES` 的长度可以是 3985、1179（不是 4 的倍数）→ 被当成垃圾丢掉 4 字节 → 流全错位。GLES 包并不保证 4 字节对齐，这个检查后来又去掉了。

**`type1Read` 的「放不下」。** `ring_stream.cpp` 里，`type1Read` 遇到「这个 xfer 放不进调用方剩余的 buffer」时直接 `return` 不消费；而 `readRaw` 的 `while (count < wanted)` 会**无限重试**。观测：host 日志每秒几万行 `type1Read hdr i=0/1 off=786432 size=653`，`main_stderr` 一度涨到 6GB。修法：部分拷贝 + 余量 stash（`mReadBuffer`），消费掉 ring entry，下次 `readRaw` 从 stash 续上。修完之后还有「每轮消费一点又回到同一个 header」的变体，于是又加了 `stuckOnSameHeader` 判断：比较循环前后 buffer 头的 header，一样就丢 4 字节重同步。

### 9.3 `system.img` 从来没更新过（花了最久）

改了一堆 `frameworks/native`（AutoBackendTexture）、`external/skia`、`frameworks/base`（SystemUI）的代码，一直以为「改了生效了但没用」——直到发现：**我们一直只上传/部署 `vendor.img`**，`system.img` 还是 12 月 13 日的旧镜像。

所有 system 侧的改动、包括我加的诊断日志，全都没在 VM 里跑过。（那些「加日志没看到」的诡异现象，全都是这个原因。）

补救：`system.img` 有 731MB，直接下载太慢（GitHub 代理 150KB/s）。做法是：远端按 8MB 分块算 md5 → 和本地比对 → 只对变化的块发 HTTP Range 请求补下来 → 写回本地镜像对应偏移。第一次对比 88 块里坏了 60 块（断点续传拼错过），又用同样的分块 md5 逐块修复到 MD5 完全一致。

### 9.4 `glBufferSubData` 把 payload 送去了另一个 ring

 guest 端（`gl2_enc.cpp`）生成的 `glBufferSubData_enc`：

```c
buf = stream->alloc(8 + 4 + 4 + 4);   // 只分配 20 字节包头
memcpy(ptr, &totalSize, 4);           // 但 totalSize 已包含 payload 长度
stream->flush();
stream->writeFully(&__size_data, 4);  // 这 4 字节走 type3 ring
stream->writeFully(data, __size_data);// payload 也走 type3 ring
```

host 从 type1 ring 读到包头（`totalSize` 已含数据），去读数据时数据却去了另一个 ring → 两个 ring 交织 → **顶点数据里的浮点数被当成包头**：`opcode=1115684864`（=64.0f）、`opcode=1112014848`（=50.0f）。修法：**整包一次 `alloc(totalSize)`，payload 用 memcpy 内联**。同样的毛病还有 `glBufferData`、`glTexImage2D`、`glTexSubImage2D`，一并改了。

### 9.5 shader / program 的「名字空间」错配

`glCreateShader` 里：

```cpp
genName(shaderProgramType, 0, true);                 // ShaderProgramType 枚举
setObjectData(NamedObjectType::SHADER_OR_PROGRAM, ...); // 另一个枚举
```

`genName` 用的是 `ShaderProgramType`（VERTEX_SHADER 等），而后面所有查找（glShaderSource/glCompileShader/glAttachShader/glLinkProgram/glGetShaderiv…）都用 `NamedObjectType::SHADER_OR_PROGRAM` → 查不到 → **全部 GL_INVALID_VALUE 0x501**。Skia 拿不到链接好的 program，SurfaceFlinger 卡在 `readFully`。`glCreateProgram` 同理。修法：统一用 `NamedObjectType::SHADER_OR_PROGRAM`。

### 9.6 `getGLString` 返回 NULL → SurfaceFlinger 段错误

`GLExtensions::initWithGLStrings` 把 `glGetString(...)` 的返回值直接丢给 `String8::setTo()` → `strlen(NULL)` → SIGSEGV。guest 的 `getGLString` 有多处 `return NULL`（context 为空、strPtr 为空、extensions 空、hostStr 为 NULL）；host 的 `getGlString` 也可能回空串。修法：host 侧四个标准 GL 字符串永远非空；guest 侧所有 NULL 出口换成合法兜底；`glGetString` 四个名字加非空保护。

### 9.7 最后一击：`gfxstream_display` feature 没开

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

### 9.8 窗口：从「1×1 的 POPUP」到「有标题栏但客户端区黑」

- crosvm 的窗口是 `WS_POPUP`，无标题栏、无任务栏按钮；上游 `window_manager.rs` 的 `set_initial_window_pos` 是 **noop**，窗口停留在 `1×1`。
- 实现 `WindowManager::set_initial_window_pos`（按显示器工作区算 1280×720、居中），`surface.rs` 在 surface 绑定时调用 `window.show()`；
- 把 `dw_style` 改成 `WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN` → 标题栏 + 任务栏按钮出现。

到 12 月 19 日深夜：能启动、能合成、`DisplayGl::post` 120 次、窗口有标题栏，但**客户端区仍然是一张黑图**（截图的非黑像素只来自标题栏）。

## 十、之后：桌面、输入、电池与硬件 Vulkan

### 10.1 12 月 20 日：黑帧的最后一刀

黑屏的最后根因不在链路，而在 **合成方式**：gfxstream 下 `GuestComposer` 的 Device 合成路径产出了黑帧。强制 `GuestComposer::validateDisplay()` 全部走 Client 合成后，桌面终于可见。

### 10.2 键鼠：不是没收到，是「被当成断开」

窗口能看之后，键鼠完全没反应。日志显示 host 事件确实到达 crosvm 并 dispatch 到 `Touchscreen` 设备，但 guest 收不到。

根因：crosvm virtio-input 把 Windows 命名管道空闲读返回的 `WouldBlock`（`ERROR_NO_DATA`，os error 232）当成了「设备断开」，三个输入 worker 在启动约 5 秒后全部退出。之后的点击都写进了没人读的管道。

修复在 `devices/src/virtio/input/mod.rs`：`EventsReadError` 若为 `WouldBlock` 就 sleep 1ms 继续轮询，只有其它错误才退出。改完 EventDevice drop 从 3 条变 0，触摸、键盘都通了。

### 10.3 电池：把 GoldfishBattery 移植到 Windows

crosvm 的 Windows 版没有 Goldfish 电池设备。把 `GoldfishBattery`（MMIO + AML + IRQ）移植到 x86_64 Windows 设备注册处，并加 `--battery type=goldfish`，guest `healthd` 开始持续上报：

```
healthd : battery l=50 v=0 t=0.0 h=1 st=1 c=900000 fc=300000 cc=10 chg=a
```

### 10.4 终端窗口：三层根因

1. crosvm 主程序是 console 子系统 → 改成 `#![cfg_attr(windows, windows_subsystem = "windows")]`，PE subsystem=2；
2. crosvm 再 fork 的 block/net/gpu/metrics 子进程没设 `CREATE_NO_WINDOW` → 在 broker 的 `spawn_unsandboxed_child` 补上；
3. app 侧由 Rust 直接 spawn crosvm（不再经过 PowerShell/VBS），并修掉启动时 `curl.exe` / `wmic.exe` 这类没隐藏控制台的探测。

### 10.5 硬件 Vulkan：两条死路与第三条路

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

## 十一、截至 2026-12-25 的现状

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

## 十二、这次真正学到的东西

**① 能编译 ≠ 会执行。** 三个最大的坑（VSYNC 缺失、参数顺序、power mode）都属于这一类：代码编译通过、逻辑看起来合理、日志还在刷，但**那行代码从未被执行，或者执行了但语义相反**。同样，「system.img 没更新」和「feature 没开」也是这个问题——**代码真的被编译、被部署了吗？**

**② 日志要打在返回处，不是入口。** 我最初把 `ALOGW("getConfigs -> %u", *outNumConfigs)` 打在函数入口，打印的是未初始化的输出参数，看起来像「返回 0 个配置」，白追了一轮。

**③ 一个变量一次改动。** 有几次同时改了设备树属性 + HWC 实现 + 内核模块，行为变化后完全无法归因。

**④ `Unsupported` 是有语义的。** HWC 的很多接口参与状态机。返回 `Unsupported` 不是「我不支持这个可选功能」，而是「我无法进入这个状态」，调用方会停在那里。

**⑤ 别顺手扩大排除范围。** 排除 `goldfish_*` 修好了 panic，但顺手多排了 `goldfish_address_space.ko`，直接把 ASG 打死。

**⑥ 「链路通」≠「有人在送帧」。** 检查管道之前，先确认有人开水龙头。

**⑦ 把静默失败变成会说话的错误。** 黑屏不会告诉你为什么，只能一层一层给它装上嘴。

**⑧ 截图要置顶。** `CopyFromScreen` 前记得 `SetForegroundWindow` / `SetWindowPos(HWND_TOPMOST)`，否则截到的是盖在上面的窗口。

## 十三、下一步

1. **硬件 Vulkan 的 `RenderThread` SEGV**：collapse 到 ASG ring 页边界的 `memmove`（`len=0x3000`），要么修 gfxstream 的 ring 边界处理，要么换 ANGLE/ring 对齐。
2. **D3D11 + wsi=vk 的 post wedge**：`DisplayVk` 的 `vkAcquireNextImageKHR` 没有超时，present 一小段后整体卡死，需要给 swapchain 路径加诊断与兜底。
3. **virtio-net / 声音 / 低内存 / 开机动画**：前两者卡在 guest 内核能力（模块缺失、驱动缺失），后两者是配置与镜像问题。
4. 目标：下一个版本做到开箱即用；在那之前，SwiftShader 是能稳定进桌面的兜底。

---

*EasyDroid 是宿主侧（Windows 桌面模拟器），WindyDroid 是系统侧（AOSP 设备树与镜像）。两者通过 GitHub Releases 交换镜像。*

*本文合并自 2026 年 12 月的三篇调试记录；原文归档在 `Archive/easydroid-crosvm-series/`。*



## 十四、两天之后：截至 2026-12-27 的现状

12 月 25 日这篇结尾的「下一步」里，最重的是 guest `RenderThread` 的 SEGV 和 D3D11 的 post wedge。
12 月 26 日白天把这两个案子结了——glyph atlas 的越界读、以及 AOSP 12 r34 缺的 12L 补丁
（SystemUI 的 `AssistManager`），记在[《「什么都没改，怎么又崩了？」》](/blog/easydroid-backend-stabilization-2026-12-26/)里。
这一节只记 12 月 26 日晚上到 27 日凌晨的变化：桌面能看见了，接下来轮到**卡顿、声音、存储、键位、窗口**。

### 14.1 卡顿：三个噪声源，一个真凶

`top` 里 400% CPU 有 200% 是 idle，系统却卡得没法用。查下来是三个叠加的噪声：

- **rild 死循环**：cuttlefish 的 `libgoldfish-rild` 在没有 qemu modem 端口时 `mainLoop` 空转、不停 `RLOGD`，长期占掉一个大核；
- **KFENCE 的 preemptible BUG 栈**在串口上一遍遍刷；
- hwcomposer 每帧 12 条 `EASYDROID` ALOGW，加 `androidboot.logcat=*:i` 全走串口。

在 boot 脚本里 `ctl.stop vendor.ril-daemon`（没有 modem 的 crosvm 里 rild 本来也无事可做），
启动参数加 `kfence.sample_interval=0`，hwcomposer 那些日志降为 `ALOGV`。结果：
**4 核里 388–389% idle、0% sys、0% iow，logd 从 top 里消失**。

### 14.2 声音：从没有驱动，到能出声

5.10 的 crosvm 内核源码里没有 virtio-snd。本轮把 `CONFIG_SND_VIRTIO` 编进 `kernel-ranchu`，
vendor 里补上 Audio HAL（448 帧）。媒体流能出声了；48 kHz 策略下 `Sample rate 48000 Hz,
HAL frame count 480`。

但**延迟还是大**：旧 HAL 下 AudioFlinger 的 track 报 `Latency 494ms`，AudioTrack buffer
`FrmCnt=22448 = 23×976`（→ afLatency ≈ 509 ms）来源还没查清。crosvm 的 win_audio 这一轮
把中间重采样缓冲的 `PERIOD_COUNT` 从 4 降到 2 做试验，44.1k 与 48k 两版轮流试。
结论只有一句：能出声，但离「不难受」还差得远。

### 14.3 存储与内存：能调，也能自动扩

- crosvm 内存 1024–16384 MiB 可调（默认 4096，上限取物理内存的 75%），设置里是一个 stepper + 预设；
- userdata 默认 **6 GiB**。设置里把 `storage.userDataMb` 调大后，**下次启动前**自动
  `e2fsck -f -y` + `resize2fs` 原地扩容，**数据保留**（静默用 WSL 的 e2fsprogs 1.47.2 兜底，
  失败回滚；只增不减）。存储设置页会直接写：「当前 8 GB → 下次启动自动扩容到 16 GB」——
  以前那句「改大小要重建数据分区」的文案删掉了。

### 14.4 输入：console pipe 不工作，换回 adb

26 日晚上曾把 crosvm 的按键注入改成写 guest 的 console named pipe
（`--serial type=namedpipe,…,console`）。实测**不生效**——往管道里写
`input keyevent KEYCODE_APP_SWITCH`，焦点纹丝不动。现在 crosvm 的输入走 adb：
`adb connect 127.0.0.1:<adbPort>`，然后 `adb shell input keyevent / tap / swipe`；
开机轮询里每 0.8 s 连一次，连上后每 10 s 续一次。

另一个坑更早理清楚：旧 config 的 `default` 方案是 **0 个绑定**，所以按 Esc 当然没反应。
现在默认方案自带 **Esc→返回、F1→主页、F2→最近任务**（加载旧配置时自动补），
模拟器窗口工具条上还加了 **返回 / 主页 / 多任务** 三个按钮，不必再怕「一进去就出不来」。
设置里也补回了 ADB 调试（开关 + 端口）。

### 14.5 窗口与前端：Material 3 重写、独立模拟器窗口、开机进度条

界面按 Material 3 重做（windybbs 的色板、Roboto Variable、64px top app bar、站点同款卡片与 chip）；
删掉两个示例插件，删掉 Fluent 风格切换（只留 Material）。还修了一个「设置点了没反应」的 bug：
`savePrefs` 只写 localStorage，内存里的 `prefs` 还是旧值，重绘后选中态就被改了回来。

窗口这边，给模拟器单独开了一个 Tauri 窗口（`emulator.html`）：里面有工具条和开机进度条
（读 guest boot 脚本的里程碑：`adbprop` → `hidden_api_policy` → `launcher drawn` → `focus` → `dnsok`），
开机完成才显示画面。踩到的坑是：crosvm 的可见窗口属于它的 **GPU 子进程**，不是主进程
——之前拿主进程 pid 去 `EnumWindows` 筛 `CROSVM_*`，永远匹配不到，所以 crosvm 窗口一直是独立
顶层窗口，Tauri 这边只剩空气。现在不再按 pid 筛，并 `SetWindowPos(HWND_TOP)` 把子窗口提到
WebView 之上。这部分刚提交，还没在真机上复核。

### 14.6 安装器：设计定了，还没写

安装器自带 crosvm 运行时（34 MB：`crosvm.exe` + `gfxstream_backend.dll` + `libslirp-0.dll` +
`r8Brain.dll` + debug CRT + `angle27045_vk`），装到 `$INSTDIR\crosvm\`。AOSP 的 8.17 GB 镜像
不随包：安装器从 **windyaosp** 读 `manifest.json`（每个文件的 size + sha256），缺什么下什么，
续传 / 重试 / SHA-256，最后写 `installed.json`。已有文件不重下，`userdata.img` 存在就不覆盖
（保用户数据）；磁盘不足、缺文件、被截短都能提前查出来。设计在
`docs/installer-design-20261227.md`，资源映射也提交了；下载器和 NSIS 钩子等镜像上传。

### 14.7 还没解决的

- **Cromite 会把 crosvm 打崩**：打开操作几下后，事件日志里 `crosvm.exe` 在 `ucrtbase.dll`
  以 `0xC0000409` 退出，stderr 最后一行是 `Encountered device lost`（`vk_decoder_global_state`）。
- **割绳子（Cut the Rope）** 安装后白屏、进不去。
- **竖屏不跟随**：应用请求竖屏时模拟器窗口不转。
- 声音延迟（14.2）。
- 设置页的 Material 3 重做仍然欠着；安装器下载器还没写。

### 14.8 截至 2026-12-27 的现状表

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
