---
title: "「窗口是 about:blank，鼠标被一个 true 吞了」——EasyDroid 12 月 27 日排障手记"
date: 2026-12-27
description: "12 月 27 日，EasyDroid 独立模拟器窗口的白屏根因是 about:blank，鼠标失灵的元凶是一个写死的 capture_mouse=true；键盘 LL 钩子的日志证实钩子活着、F1 能被识别，也把 VM 早退的嫌疑指向 Unhandled scancode。另有冒烟工具、libhoudini 镜像、三次失败的 Lawnchair 补丁、48 kHz 音频，以及还没做成的部分。"
tags: ["Android", "crosvm", "AOSP", "EasyDroid", "Tauri", "输入", "调试"]
category: blog
---

> 12 月 26 日晚上，EasyDroid 已经能在 crosvm + WHPX 上把 AOSP 12 开进桌面（见[《「什么都没改，怎么又崩了？」》](/blog/easydroid-backend-stabilization-2026-12-26/)和[更早的长文](/blog/easydroid-crosvm-android12-journey/)）。12 月 27 日一整天，修的其实是「看起来能用」到「真的能用」之间的三件事：一个白屏的独立窗口、一只被全局钩子吞掉的鼠标，和一条惹祸的 F1。没有一件是新增功能。

## 一、独立模拟器窗口：它从出生起就是 about:blank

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

## 二、鼠标「像失灵了一样」：一个写死的 true

症状是鼠标「像失灵了一样」：根因是全局低级鼠标钩子（`WH_MOUSE_LL`）。启动模拟器时 `CompiledScheme::from_config(&config.key_map, true, surface)` 的第二个参数是 `capture_mouse`，被硬编码成了 `true`。只要方案里带瞄准 / 开火绑定，右键就会吞掉全系统的鼠标事件，连别的窗口也一起遭殃。

修法（commit `8bc16c6`）只有一行：`true` 改成 `false`。全局鼠标捕获钩子不武装了。

值得记一笔：钩子本身是为「在模拟器里玩游戏要用鼠标瞄准」做的，功能出发点没错，错在把「模拟器窗口里的相对鼠标捕获」做成了「全系统捕获」。全局输入钩子这种东西，默认值应该永远是关，由用户在一个看得见的开关上打开；一行 `true` 能让整台电脑的鼠标像坏掉一样，代价比功能本身大。

## 三、键盘 LL 钩子：证明它活着，然后看着 VM 退场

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

## 四、上午：冒烟工具、镜像和三次白干的 smali

窗口和钩子是下午的戏。上午的活更像「先把尺子造出来」：

- **`easydroid-smoke`**（`8aba84d`）。一个命令行冒烟工具，用和桌面 App 完全相同的 `build_crosvm_launch_spec` 启动 crosvm，等串口里的 `EASYDROID dnsok=`，然后用 adb 跑一轮检查、写 JSON 报告。检查有开机、adb、native bridge、launcher 焦点、包数量、Settings 往返、HOME、crash buffer、tombstone、dmesg、crosvm 存活、`device lost`、`AudioOut` 采样率，以及可选的 APK 安装 / 启动 / 不崩和 soak；不传 APK 的基线是 15 项。它成了这一天所有改动的裁判：09:56 14/14、11:04 16/16、11:32 15/15（boot 144 秒）；11:56 那次 13/15 卡在 `launcher_focus`，查下来是刚开机时焦点查询的时序抖动，给焦点检查加了重试（`594b777`）后 12:00 回到 15/15，11:53–12:00 的三轮 boot 是 134–135 秒。
- **ARM 转译镜像**。默认的 `images-houdini-1280` 和 libndk 的 `images-mini160` 两套；`armTranslation` 可选 `houdini`（默认）或 `ndk`。ndk 那套原来缺 23+23 个 `libndk_translation_proxy_*` / `exec_region` 文件，补上之后仍崩在 `AppProcessPostInit → pthread_exit → __cxa_thread_finalize`；houdini 那套确认了 Java 加载器真的调进了 `libhoudini.so`，然后游戏在 Houdini 的致命处理里故意写 `0xdead0000` 触发 trap，以 `Fatal ID 0x1901d1`、`SIGABRT` 收场。连「Houdini 确实被调用了」都只是说明加载路径到了它，不是说明 ARM 能跑；割绳子和昨天一样，还是崩。更糟的是 tombstone 是 0 字节，first fault 压根没落盘。
- **Lawnchair 的 QuickStep 弹窗**。根因不是 AOSP 的警告，是 Lawnchair 12.1 α4 自己只支持 API 32，guest 是 API 31，`compatible=false` 于是弹「Incompatible System Integration」，顺带让 `TouchInteractionService.onBind()` 返回 null。三次 smali 补丁：强行 `recentsEnabled=true` → `InflateException`；改名 + 弹窗 no-op → `NoSuchFieldError`；精简版 NPE 守卫 + no-op → `IncompatibleClassChangeError`。全部真机失败、全部回滚，现在镜像是原版 APK。结论是要去找 API 32 的 Lawnchair，或者从 AOSP 源码重建，别再用 `qs-work` 里那些 APK。
- **48 kHz 音频**。vendor policy 的 primary output `samplingRates` 从 44100 改成 48000，写回镜像；11:20 那轮冒烟的 `audio_output_48000` 通过。但这只证明输出线程的采样率是 48 kHz——铃声、通知这些非媒体流是否真的响，延迟有没有改善，还没有人耳验证和实测数字。
- **开机提速**。把 `easydroid-reinput.sh` 里的固定 `sleep` 换成有界轮询，稳态开机从 148–151 秒降到 134–144 秒；冷首启的 281 秒是另一回事（zygote 首次校验），没动。

还有一件事只有设计没有代码：**安装器**。自带 crosvm 运行时（约 34 MB）；8.17 GB 的 AOSP 镜像不随包，按 `windyaosp` 的 `manifest.json` 逐文件校验 size + sha256、缺啥下啥、支持续传；`userdata.img` 已存在就不覆盖。下载器和 NSIS 钩子还没写。

## 五、下午：还在做，先别算完成

写到这儿的时候，下面这些恰好都在进行中，**没有任何一项有最终验证结果**：MuMu 风格的窗口重做（键位映射浮层和日志按钮直接放进窗口，不再单开窗口）、分辨率自定义、弹出到桌面的修复、多任务按钮、用两个 APK 做冒烟（割绳子 `gsz1_913230.apk`、蔚蓝档案 `BlueArchive.apk`），以及安装器。相关代码有些已经躺在工作区里，但改动不等于交付；等测试跑完、结果落盘再写。

回头看一眼时间：11:00、12:00、13:00，再到下午，deadline 一个接一个。Lawnchair 补丁打了三次，键盘映射返工两轮，模拟器窗口修完嵌入又修白屏；窗口和鼠标这两件最后能拿出来的是两个 commit：一个把窗口挪到 setup 里创建，一个把 `true` 改成 `false`。教训很朴素：**「已提交」「能编译」「有截图」都不是「能用」；猜测写成结论，下一轮就要花更多时间返工。** 待验证的写待验证，没做成的写没做成。

## 六、没做成的部分 / 下一步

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

## 14:10 更新：崩溃根因是 gfxstream 的 host GL 并发，不是 F1

下午把那次 `0xC0000374` 的 minidump 符号化之后，结论改了：crosvm 的 Main 进程是原生堆损坏崩溃，崩溃线程是 gfxstream 的 RenderThread，栈在 `releaseGlContext → eglMakeCurrent(NULL) → flush() → ANGLE`；之前几份 dump 分别落在 `glBlitFramebuffer` 之后、`TransferRead → glReadPixels`（**没有持有** `hostGlCommandMutex`）等不同位置。F1 的两条 `Unhandled scancode` 只是另一个线程在崩溃之后打的，和崩溃无关。

给 `virtio_gpu_frontend.cpp` 的 `transferReadIov` / `transferWriteIov` 入口加上 `hostGlCommandMutex`（递归锁，11 行），增量编译 49 秒出新 `gfxstream_backend.dll`（sha256 `AF326910…`）。之后 `easydroid-smoke --timeout 420 --soak 60` **18/18 PASS**（含 settings_roundtrip、home_key、soak_alive）；带 `gsz1_913230.apk` 的那轮 18/21，crosvm 与 soak 全活，3 个 FAIL 是 guest 侧的 Lawnchair `Application Error` 弹窗——不是 host 崩。基线崩率约 6/21，两轮干净只能算中等偏强信号，不是统计证明。

同一时段还做了：模拟器窗口重做成 MuMu 风格深色顶栏，按键映射和启动日志都收进模拟器窗口内（不再弹独立小窗）；「弹出到桌面」改成 `SetParent(NULL)` + 恢复 `WS_CAPTION` + `SWP_FRAMECHANGED`（真机 EnumWindows 验证 `parent=0`、`style=0x96CF0000`）；分辨率设置加了 1366×768 / 1440×900 / 2560×1440 三个预设和 320–3840 × 320–2160 的自定义宽高；`EasyDroid_0.2.0-alpha_x64-setup.exe`（321 MiB）已打包。

仍然没解决的：**多任务按钮**（`KEYCODE_APP_SWITCH` 之后屏幕还是设置页，recents 属于 QuickStep，被 Lawnchair 的 API 32 不兼容拖死）；**Lawnchair 独立版本**没有做；**ARM 应用**依旧崩在 houdini（`0x1901d1`），**x86_32** 仍缺 32 位 ABI；**蔚蓝档案**在稳定性修复后没来得及重跑；MuMu 那种画布拖点按的键位编辑器只做到一半、编译不过被回退，现在是列表式编辑器。