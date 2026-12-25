---
title: "黑屏七十二小时：crosvm 上 Android 画面为什么出不来"
date: 2026-12-13
description: "BOOT_COMPLETED 之后屏幕依然是黑的。这篇记录第二程：给 HWC2 每个入口插桩、发现 VSYNC 从未实现、参数顺序传反、电源状态机被 Unsupported 卡死，以及 crosvm Windows 上 adb 通道从零补起的全过程。"
tags: ["Android", "crosvm", "SurfaceFlinger", "HWC2", "调试"]
category: blog
---

> 上一篇写到 AOSP 12 在 **Windows + crosvm + WHPX** 上跑到了 `BOOT_COMPLETED`。
>
> 那是个里程碑，但不是终点：**系统起来了，屏幕还是黑的。**
>
> 这篇记录接下来的七十二小时。结论先说：黑屏不是「图形栈没通」，而是**四个彼此独立的 bug 叠在一起**，其中三个属于「代码看起来对、实际从未被执行」。

## 一、先承认一件事：我一开始判断错了

BOOT_COMPLETED 之后，我的第一反应是「GPU 链路还有问题」，于是花了大量时间在 ASG 共享内存、fence、capset 上。

这些确实有真问题，也都修好了：

```
slirp: forwarding 127.0.0.1:5555 -> 10.0.2.4:5555     ← 后来的网络修复
[gfxstream] createContext id=2 name=android.hardwar
[gfxstream] ASG cmd opcode=0x1001 ctx=2
[gfxstream] ASG cmd opcode=0x1003 ctx=2
[gfxstream] PING_WITH_RESPONSE resourceId=2
R3D: id=2 target=2 format=67 bind=0x50140008 w=1280 h=720 d=1
submit3d: flags=0x1 fence=2
```

ASG ping 返回 `12288 1048576`，fence 从 1 到 52 全部立即 `OkNoData`，宿主 GPU 被正确识别成 `NVIDIA GeForce GTX 1060 3GB, Vulkan 1.4.312`，`externalMemoryMode: OpaqueWin32`。

**链路是通的。** 但窗口依然全黑。

真正的教训是：**「链路通」和「有人往链路里送帧」是两件事。** 我一直在检查管道，却没检查有没有人开水龙头。

## 二、换方法：不要猜，把每个入口都插桩

之前所有判断都基于「读代码推测」，这在跨十几个组件的系统里非常不可靠。

于是我换了个笨办法：**给 HWC2 的每一个方法入口打日志**。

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

## 三、坑一：VSYNC 根本没有实现

顺着 `setVsyncEnabled` 往前查，发现 `GuestComposer` 里：

```bash
$ grep -rn "vsync\|VSYNC" GuestComposer.cpp GuestComposer.h DrmPresenter.cpp DrmPresenter.h
（空）
```

**一个 VSYNC 相关的字都没有。**

SurfaceFlinger 的合成节拍完全由 VSYNC 驱动：收到 VSYNC → 检查有没有需要重绘的 layer → `validateDisplay` → `presentDisplay`。没有 VSYNC，它就一直等。

于是补了一个 60Hz 的生成器：

```cpp
mVsyncThread = std::thread([this]() {
  auto next = std::chrono::steady_clock::now();
  while (!mVsyncStop) {
    next += std::chrono::microseconds(16667);   // 60 Hz
    std::this_thread::sleep_until(next);
    std::lock_guard<std::mutex> guard(mStateMutex);
    auto it = mCallbacks.find(HWC2::Callback::Vsync);
    if (it == mCallbacks.end() || it->second.pointer == nullptr) continue;
    if (mDisplays.empty()) continue;
    auto vsync = reinterpret_cast<HWC2_PFN_VSYNC>(it->second.pointer);
    auto now = std::chrono::system_clock::now().time_since_epoch();
    int64_t ts = std::chrono::duration_cast<std::chrono::nanoseconds>(now).count();
    vsync(it->second.data, mDisplays.begin()->first, ts);
  }
});
```

## 四、坑二：参数顺序传反，60 次/秒的错误

加上生成器后，日志变成这样：

```
E HWComposer: onVsync failed for HWC display 1797137514162442000: Invalid HWC display
E HWComposer: onVsync failed for HWC display 1797137514179197000: Invalid HWC display
E HWComposer: onVsync failed for HWC display 1797137514195829000: Invalid HWC display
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

## 五、坑三：`setPowerMode` 用 `Unsupported` 卡死了状态机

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

## 六、坑四：`getDisplayConnectionType` 是 HWC2.4 的 API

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

Android 12 对 2.0 设备会回退到 `getDisplayType`，这条路我们实现了（返回 `Physical`），所以后来 `Missing internal display` 归零了。

但更早一步的坑是：为了绕开这个，我先给设备树加了

```
hwservicemanager.external.displays=0,1280,720,160,160
```

用**外部屏**的方式让 SurfaceFlinger 至少能拿到一块屏。这个改动救活了启动流程，也埋下了后面「SF 不建 layer」的伏笔——**外部屏不是主屏，主屏缺失时图层创建路径会静默失败**。

## 七、坑五：HWC 选错了实现

goldfish 提供两套 HWC 实现，选错会得到完全不同的行为：

| 实现 | 呈现方式 | 适用 |
|---|---|---|
| `hwcomposer.drm_minigbm` | 直接 DRM | 有真实 DRM 设备 |
| `GuestComposer`（`ro.hardware.hwc=guest`） | `DrmPresenter` → `drmModeSetCrtc` | Cuttlefish |
| `HostComposer` | gfxstream `HostConnection` over ASG | Android 模拟器原生路径 |

我先用了 `drm_minigbm`，得到 `getDisplayAttribute ... BadConfig`；换 `GuestComposer` 后 `BadConfig` 消失、窗口也出来了，看起来是对的——但它的呈现依赖 guest 内核发出 `SET_SCANOUT` / `RESOURCE_FLUSH`，而这两个命令**在 crosvm 日志里从来没出现过**。

换 `HostComposer` 后 `HostConnection` 建立成功，`ResourceCreate3d` 从 1 增加到 3，但 `presentDisplay` 依然是 0——因为 `HostComposer` 走的是 ASG 内部协议，不经过 HWC 的 present。

> 这三条路各修好了一部分，但没有一条单独走通。这是整件事最消耗时间的地方。

## 八、内核 panic 三连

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

`goldfish_pipe` / `goldfish_sync` / `goldfish_battery` 在 crosvm 下没有对应设备，加载后注册了错误的回调，破坏 VMA 记账。

处理：从 vendor ramdisk 的模块列表里排除它们。

**但这里我犯过一个代价很大的错误**：顺手把 `goldfish_address_space.ko` 也排除了。它是 **ASG 的设备驱动**（`/dev/goldfish_address_space`），排除后 ASG ping 全部卡在 `EBUSY`，图形栈直接报废。

**③ `intel_pstate` 读未实现的 MSR**

```
unchecked MSR access error: RDMSR from 0x1ad at rIP: ... (core_get_turbo_pstate+0xa/0x80)
Call Trace:
 intel_pstate_init+0x207/0x2e7
Kernel panic - not syncing: Fatal exception
```

`intel_pstate` 在 `core_get_turbo_pstate()` 里读 MSR `0x1ad`（turbo ratio），WHPX 不模拟这个 MSR，未检查访问直接致命。

处理：排除 `intel_pstate.ko`。顺带一提，这个 panic 是**间歇性**的——取决于模块加载时机，所以很容易被误判成「随机崩溃」。

## 九、窗口：三个独立的小 bug

**① 16 个黑色窗口**

crosvm 给每个 scanout 都建窗口，一次性弹出 16 个黑框。原因是窗口创建时就带了 `WS_VISIBLE`。

**② 窗口不显示**

去掉 `WS_VISIBLE` 后变成 0 个窗口——因为 `WS_POPUP` 不带 `WS_VISIBLE` 就是隐藏的，而 crosvm 自己从不调用 `ShowWindow`。

正解：在 `Surface::new` 里，当 `!display_params.hidden` 时显式 `window.show()`。

**③ 窗口是 1×1**

crosvm Windows 的窗口管理器原本是 `NoopWindowManager`，不做任何尺寸计算。换成真实实现后：

```rust
// fit the window into the monitor work area, preserving aspect ratio
let margin = 64;
let scale = ((work_w - margin) as f32 / w as f32)
    .min((work_h - margin) as f32 / h as f32);
```

窗口变成 `1280x720 @ (160,70)`。

## 十、网络：从「crosvm 不支持」到「我自己实现」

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

**③ vsock 只支持 guest 主动发起**

```rust
async fn handle_vsock_connection_request(&self, header: virtio_vsock_hdr) -> bool {
    // 只处理 guest 发来的 CONNECT_REQUEST，host 侧被动创建 pipe
}
```

adbd 在 guest 监听 vsock:5555，宿主无法主动连入。

于是我做了三件事：

**启用 feature**（crosvm 根 `Cargo.toml`）：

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

这块没做完。下一步是给 Windows 补一套 virtio-net 设备挂载。

## 十一、最后的卡点，以及它意味着什么

把所有修复合起来，现在的状态是：

```
D:getType -> 0 (Physical)          ✓
D:getConfigs -> 1 configs          ✓
D:setPowerMode mode=2 -> None      ✓（不再拒绝）
D:setVsyncEnabled                  ✓
────────────────────────────────
createLayer     = 0
validateDisplay = 0
presentDisplay  = 0
```

SurfaceFlinger 拿到了一块**合法的主屏**（类型正确、配置正确、电源状态可接受、VSYNC 正常投递），**但仍然不创建任何 layer**。

这说明问题已经不在 HWC 之下，而在 HWC 之上的图层创建路径——很可能与之前那个「用外部屏骗过启动」的临时方案有关。

而要继续往下查，必须有 `dumpsys SurfaceFlinger`；要 adb，就必须先补完 virtio-net。**三个问题串成了一条链**。

## 十二、这次真正学到的东西

**① 能编译 ≠ 会执行**

三个最大的坑（VSYNC 缺失、参数顺序、power mode）都属于这一类：代码编译通过、逻辑看起来合理、日志还在刷，但**那行代码从未被执行，或者执行了但语义相反**。唯一可靠的判断方式是插桩。

**② 日志要打在返回处，不是入口**

我最初把 `ALOGW("getConfigs -> %u", *outNumConfigs)` 打在函数入口，打印的是未初始化的输出参数，看起来像「返回 0 个配置」，白追了一轮。**输出参数必须在写完之后打。**

**③ 一个变量一次改动**

有几次我同时改了设备树属性 + HWC 实现 + 内核模块，结果行为变化后完全无法归因。后面强制自己一次只动一处，效率反而高得多。

**④ `Unsupported` 是有语义的**

HWC 的很多接口参与状态机。返回 `Unsupported` 不是「我不支持这个可选功能」，而是「我无法进入这个状态」，调用方会停在那里。宁可接受并忽略，也不要拒绝。

**⑤ 别顺手扩大排除范围**

排除 `goldfish_*` 修好了 panic，但我顺手多排了一个 `goldfish_address_space.ko`，直接把 ASG 打死，白折腾半天。**最小改动**这条原则在系统级调试里格外重要。

## 下一步

1. 给 crosvm Windows 补 virtio-net 设备挂载 → 解锁 adb
2. 用 `dumpsys SurfaceFlinger` 定位「不建 layer」的真实原因
3. 把 QEMU 的电池/传感器等 goldfish 设备实现搬到 crosvm，补齐设备模型
4. 目标：下一个版本做到开箱即用

现在这个版本（`v0.1.0-alpha`）在 Release 里明确标注了「**无 UI**」——前端、安装器、镜像、GPU 栈都是可用的，但画面还没通。**该说的说清楚，比假装能用要好。**
