---
title: "开源协议不是装饰：MuMu 与网易版 Minecraft 的开源合规核查"
date: 2026-12-31
description: "从 MuMu 的 VirtualBox 源码包、内核与 BusyBox，到 Lawnchair 里藏着的 GPL 依赖、Game Booster 的 traceroute，以及网易 1.21.11 的 FancyModLoader 与 1.12.2 的 LaunchWrapper——一次尽量只读、可复现的开源合规核查。"
tags: ["开源合规", "GPL", "LGPL", "Minecraft", "NeoForge", "MuMu", "VirtualBox"]
category: blog
---

> 这不是一篇“维权檄文”，也不是法律意见，只是一次技术核查的记录。
>
> 起因很偶然：我在给 EasyDroid 做许可证梳理时，顺手看了看 MuMu 模拟器。结果越查越深：VirtualBox、Linux 内核、BusyBox、Lawnchair、traceroute、FancyModLoader、LaunchWrapper……最后变成了一份跨模拟器和游戏客户端的开源合规核查。
>
> 结论先说：**MuMu 有多个可复现的 GPL/LGPL 源码义务缺口；网易版 Minecraft 1.21.11 分发了修改过的 FancyModLoader，涉嫌违反 LGPL-2.1；1.12.2 则是 Forge 原版、LaunchWrapper 被改，许可证性质完全不同。**
>
> 但也有一些一开始看起来“很可疑”的东西，查完并不是 GPL 问题：Lawnchair 15 本体是 Apache-2.0，Root Explorer 是闭源商业软件且没有打包 BusyBox，Google Installer 里也没有发现 GPL。**可疑不等于违规，证据要一条条落到许可证上。**

## 一、为什么要查

EasyDroid 第一方代码选择了 **GPL-3.0-or-later**，虚拟化后端用 **crosvm（BSD-3-Clause）**，AOSP 定制按 **Apache-2.0**。既然自己吃开源这碗饭，就想确认一下：那些用开源组件做商业模拟器/客户端的公司，到底有没有按规矩来。

核查方法一直很克制：**只读**。不修改安装、不注入进程、不反编译完整逻辑；只做哈希、版本元数据、ZIP/JAR/DEX/ELF 清单、字符串级别的检查，以及和官方源码/JAR 的对照。为了查看 Android 镜像里的应用，我会通过 ADB 拉取 APK 到本地分析，但不会改动设备。

本文所有路径只保留包内/设备内的相对路径或公开的官方地址。下面提到“没有找到源码”，指的是截至核查时在安装目录、公开许可证文件、官网和公开搜索中没有找到有效渠道；如果对方后续补充了源码，结论应以新渠道为准。

## 二、MuMu 的 VirtualBox：给了源码包，但对不上二进制

### 1. 安装包里有什么

本机安装的是 MuMu 模拟器 **6.8.25.0**（Android 15 镜像）。安装目录里能看到一整套 VirtualBox 组件：

- `VBoxVMM.dll`、`VBoxRT.dll`、`VBoxDD.dll`、`VBoxDD2.dll`
- `VBoxManage.exe`、`VBoxNetDHCP.exe`、`VBoxNetNAT.exe`
- `VBoxEFI-amd64.fd`、`VBoxEFI-x86.fd`
- `MuMuNxVMMR0.r0`、`nemu-vboxmanager.dll`

`VBoxVMM.dll` 的版本资源写得很直白：

```text
FileVersion      : 7.2.4.170995
CompanyName      : NetEase Corporation
ProductName      : NetEase VM MuMuNx
FileDescription  : VirtualBox VMM
OriginalFilename : VBoxVMM.dll
PE TimeDateStamp : 2026-12-10 11:11:56 UTC
```

所有 VirtualBox 二进制的 PDB 路径都指向同一个构建目录，形如：

```text
nemu-vbox7-source-code\20260702\out\win.amd64\release\obj\...
```

所以“MuMu 基于 VirtualBox”不是猜的，是安装目录里明明白白摆着的。VirtualBox 基础包是 **GPLv3**。

### 2. 网易确实给了源码包

`licenses.txt` 的 `# virtualbox` 一节里有 `## Links to the modified libraries`，列了 5 个链接：

```text
https://a11.gdl.netease.com/NemuBox-5.0.14.7z
https://a11.gdl.netease.com/NemuBox6.7z
https://a11.gdl.netease.com/NemuBox9.zip
https://a11.gdl.netease.com/NemuBoxX.7z
https://a11.gdl.netease.com/NEMUVBox-7.2.4.7z
```

我下载了 `NEMUVBox-7.2.4.7z`（171,317,689 字节）：

- 7-Zip 完整性测试通过；
- 解压后 **57,516 个文件、4,354 个目录、1,079,284,851 字节**；
- 是完整的 `VBox-7.2.4` 源码树，带 `Config.kmk`、`configure`、`Makefile.kmk`、`Version.kmk`、`src/`、`include/`、`kBuild/`、`tools/`；
- 有网易定制文件 `TargetConfig.kmk`：

```make
BUILD_VBOX_TARGET_NORMAL_NAME = MuMuNx
VBOX_VENDOR = NetEase Corporation
VBOX_PRODUCT = NetEase VM $(BUILD_VBOX_TARGET_NORMAL_NAME)
```

- 源码里也确实有 `MuMuNxVMMR0.r0` 等改动；`PDMLdr.cpp` 等文件与上游 7.2.4 不同。

**所以“MuMu 完全没开源”不准确。** 至少在 VirtualBox 这条线上，它确实给了一份带 NetEase 定制的源码包。

### 3. 但这份源码包不是完整的对应源码

我做了两轮全量文本检索：

- 第一轮：`src\VBox\VMM` 下 29,581 个文本文件、490.6 MB；
- 第二轮：整个解压源码树 38,634 个文本文件、662.7 MB。

搜索以下 4 个标记，结果全部是 **0**：

```text
SetEMTAffinity
EfficientCore
NEMU_VBOX_HYPERVISOR
NEMU:
```

但已安装的 `VBoxVMM.dll` 里明明有：

```text
NEMU: VMMR3SetEMTAffinity GetAllEfficientCoreMask failed %d
NEMU: VMR3ReqCallNoWait failed for EMT-%u: %Rrc
VMMR3SetEMTAffinity
```

`VBoxRT.dll` 里也有 `NEMU_VBOX_HYPERVISOR_SVCEXE_PATH`、`MuMuNxSup.sys` 等标记。

更关键的是时间线：

- 二进制构建目录：`20260702`；
- PE 时间：`2026-12-10`；
- 源码包打包：`2026-07-16`，链接 Last-Modified：`2026-07-24`。

**源码包里的 NetEase 改动并不包含当前二进制中的全部 NEMU 逻辑。** 它可能是版本不对应，也可能只公开了部分修改。GPLv3 要求的是生成该二进制的完整 Corresponding Source，不是任意一份 7.2.4 源码。

### 4. 更深一层：Android 客体里还有两个 VirtualBox/MuMuVMM 二进制

本来我以为 VirtualBox 的线索只到 Windows 主机这一层。后来把 Android 客体的 `/vendor/bin` 也扫了一遍，发现了：

- `/vendor/bin/nemuVM-nemu-service`：534,632 字节
- `/vendor/bin/nemuVM-nemu-control`：489,320 字节

这两个二进制里有大量 VirtualBox 代码特征：

```text
VBoxServiceTimeSyncWorker
VBoxServiceTimeSyncSet
/VirtualBox/GuestAdd/VBoxService/--timesync-*
IPRT
VERR_*
Copyright (C) 2009-2012 Oracle Corporation
```

更直接的是调试路径：

```text
vendor/netease/mumu/tools/muvm6box-nemux/bd-tools/MuMuVMMService/MuMuVMMService.cpp
vendor/netease/mumu/tools/muvm6box-nemux/bd-tools/MuMuVMMControl/MuMuVMMControl.cpp
vendor/netease/mumu/tools/muvm6box-nemux/bd-tools/MuMuVMMGuestR3Lib/MuMuVMMGuestR3LibGuestProp.cpp
vendor/netease/mumu/tools/muvm6box-nemux/bd-tools/virtualbox/r3/...
vendor/netease/mumu/tools/muvm6box-nemux/bd-tools/virtualbox/common/...
```

还有一堆 NEMU 自己的改动标记：

```text
MUMUVMM_RELEASE_LOG
MuMuVMMService
MuMuVMMControl
MuMuVMMVMM.dll/so/dylib
MuMuVMMNetDHCP
DRV_MUMUVMMHDD
VERR_COM_MUMUVMM_LOWEST
MuMuVMMGuestPropSvc
/dev/mumuvmmguest
```

这不是简单重命名。它把 VirtualBox 的 VBoxService、guest 属性服务、错误码等改成了 MuMuVMM 体系。

然后我去查 MuMu 公开的 `NEMUVBox-7.2.4.7z` 源码包。对解压后的 `VBox-7.2.4` 源码树（36,325 个文本文件）做检索：

| 检索词 | 在公开源码包中的命中 |
|---|---:|
| `muvm6box` | 0 |
| `nemux` | 0 |
| `MUMUVMM` | 0 |
| `MuMuVMM` | 0 |
| `nemuVM-nemu-service` | 0 |
| `nemuVM-nemu-control` | 0 |

源码包里有原生 VirtualBox 的 `src/VBox/Additions/common/VBoxService/VBoxService.cpp`、`VBoxServiceTimeSync.cpp` 以及 IPRT 的 `semeventmulti-posix.cpp` 等通用文件，但：

- 没有 `MuMuVMMService/`、`MuMuVMMControl/`、`MuMuVMMGuestR3Lib/` 这些 NEMU 改动目录；
- 没有 `vendor/netease/mumu/tools/muvm6box-nemux/bd-tools/...` 的 Android 构建树/补丁；
- 没有二进制中出现的 `MUMUVMM_*`、`MuMuVMM*` 等字符串；
- 没有生成 `nemuVM-nemu-service`、`nemuVM-nemu-control` 的构建配置。

**所以这两个客体二进制是 VirtualBox GPLv3 的 MuMuVMM 修改版，而当前公开的 NEMUVBox 7.2.4 源码包只能覆盖一部分通用 VirtualBox 源码，覆盖不了它们。**

---

## 三、MuMu 的 Linux 内核：KernelSU 与 NEMU 改动，源码仍然缺失

MuMu 的 Android 15 镜像里，启动分区中的 `kernel` 有 12,362,752 字节，banner 是：

```text
6.1.90-perf+ (build-user@build-host) #6 SMP PREEMPT_DYNAMIC Thu Dec 24 10:44:16 UTC 2026
```

内核二进制里能找到：

```text
kernelsu.
NEMU_DEFAULT_DENY_RULES
libnemuVMprop.so
mumu_
NEMU
```

设备上的 `/proc/config.gz` 也可以直接读到：

```text
CONFIG_LOCALVERSION="-perf"
# CONFIG_MODULE_SIG is not set
CONFIG_MODVERSIONS=y
CONFIG_KSU=y
# CONFIG_KSU_DEBUG is not set
# CONFIG_KSU_DISABLE_MANAGER is not set
# CONFIG_KSU_DISABLE_POLICY is not set
```

也就是说，这是带 **KernelSU** 和 **NEMU/MuMu 改动**的定制 Linux 内核，KernelSU 不是外部模块，而是直接编进了内核。Linux 内核是 **GPLv2**，KernelSU 是 **GPLv3**。

但 `licenses.txt` 里虽然有 Linux 的 GPL-2.0 文本和 KernelSU 的 GPL-3.0 文本，整份文件 **只有 5 个源码链接，全部是 NEMU VirtualBox 压缩包**，没有任何 Linux 内核或 KernelSU 的源码链接。安装目录、官网 sitemap、公开搜索里也没找到。

镜像里的 `/system/etc/user_app/KernelSU.apk` 是官方 v3.2.5 原版：大小 9,083,665 字节，SHA-256 `1417081413BF7AB1DE8E440ECBCB62685037C8F28F048F0F8B79E305B31AB916`，与官方 GitHub release 的 `KernelSU_v3.2.5_32525-release.apk` 完全一致。**所以问题不在 KernelSU 管理器 APK，而在内核源码与对应要约。**

---

## 四、MuMu 的 BusyBox：GPLv2 被自己的 NOTICE 标成了 Apache-2.0

### 1. 基础镜像里的 BusyBox

Android 15 客体的 `/system/xbin/busybox`：

- 大小：1,325,608 字节
- SHA-256：`8A1B8A42A46A8A467E23AF10860555A17C2C59B140F127DCB24B3C6990B0DEFB`
- 版本字符串：

```text
BusyBox v1.22.1 bionic (2021-11-01 15:38 +0800) multi-call binary.
BusyBox is copyrighted by many authors between 1998-2012.
Licensed under GPLv2. See source distribution for detailed copyright notices.
Merged for bionic by tpruvot@github
```

它有 242 个 applet，并且在基础镜像 `system.vdi` 中也能直接扫描到同样字符串，说明它属于 MuMu 基础系统镜像，而不是用户后来装的工具。上游来源很可能是 <https://github.com/tpruvot/android_external_busybox>；该仓库的 `LICENSE` 写明 BusyBox 是 **GPLv2-only**。

### 2. MuMu 自己的 NOTICE 标错了许可证

MuMu 客体内 `/system/etc/NOTICE.xml.gz`（解压后约 6.45 MB，5,497 个 `file-name` 条目）里有：

```xml
<file-name contentId="3b83ef96387f14655fc854ddc3c6bd57" lib="Android">//system/xbin/busybox</file-name>
```

其中 `contentId="3b83ef96387f14655fc854ddc3c6bd57"` 对应的许可证正文是 **Apache License 2.0**（11,358 字节）。也就是说：

- MuMu 的 NOTICE 把 BusyBox 归到 `lib="Android"`，套用了 Apache-2.0 文本；
- BusyBox 二进制自己写着 **GPLv2**；
- MuMu 主机 `licenses.txt` 里 `BusyBox`/`busybox` 出现 **0 次**；
- 该文件 `Links to the modified libraries` 只有 5 个 NemuBox/VirtualBox 源码链接，没有 BusyBox；
- 未在 MuMu 官网、帮助页或公开搜索中找到 BusyBox 的源码页面/书面要约。

这不是“没写清楚”那么简单：**把 GPLv2 二进制标成 Apache-2.0，属于许可声明错误；同时没有提供 GPLv2 要求的源码或有效书面要约，是新的 GPLv2 合规缺口。**

### 3. 公平的边界

BusyBox 上游（以及 tpruvot 的 bionic 移植）本身是公开源码。若 MuMu 只是原样复制了某个公开版本、没有修改，理论上“对应的上游源码”存在。

但 GPLv2 第 3 条要求分发二进制时随附完整对应源码，或随附有效的书面要约；仅仅“源码在 GitHub 上”并不自动等于 MuMu 已履行分发义务，尤其 MuMu 既没有指明对应版本/提交，还在自己的 NOTICE 中给了错误的 Apache-2.0 许可。要完全坐实，还需确认 MuMu 的 BusyBox 是否对上游做过修改，以及 MuMu 是否另有未公开的书面源码要约。

---

## 五、Lawnchair：Apache-2.0 的本体，却藏着 GPL 的依赖

这一条是我觉得最值得写出来的“反转”。

### 1. MuMu 里的 Lawnchair 确实被大改

- 设备路径：`/system/priv-app/Lawnchair/Lawnchair.apk`
- 包名：`app.lawnchair`
- 应用标签：`Lawnchair`
- 版本：`15.0.0.10`（versionCode `15000010`，targetSdk 35，仅 x86 原生库）
- 大小：**41,817,636** 字节
- SHA-256：`536687FC8979531D06FBC4ECC437B4D7B9D82DA2C9548374952811BB431C1588`
- 签名：MuMu 使用的 AOSP 测试证书（`CN=Android, OU=Android, O=Android, ... EMAILADDRESS=android@android.com`）

官方 Lawnchair 15 Beta 3（GitHub release `v15.0.0-beta3.0`）对照：

- 大小：17,314,003 字节
- 版本：`15.Beta 3`（versionCode `1500020300`）
- 签名：`CN=Lawnchair, OU=Lawnchair, O=Lawnchair, ... C=PL`

按 DEX 的 `class_defs` 统计实际定义类：

| 包前缀 | MuMu 版 | 官方 15 Beta 3 |
|---|---:|---:|
| `com.mumu.*` | **111** | 0 |
| `com.netease.*` | **18** | 0 |
| `app.lawnchair.*` | 379 | 418 |
| `com.android.launcher3.*` | 3,535 | 3,054 |
| `com.android.quickstep.*` | 1,497 | 1,242 |
| 合计 | 33,986 | 23,513 |

MuMu 的 APK 里有 `com.mumu.core.ad.StartupAdRecord`、`com.mumu.core.service.*`、`com.mumu.core.search.*`、`com.mumu.nemuinit.*` 等类，以及 `com.netease.ps.nemu.nemu_cloner_sdk.*`。这说明它不是“把官方 Lawnchair 原样塞进系统”，而是深度定制并重新签名。

MuMu 版 APK 记录的 VCS revision 是 `0beb9ca407d661e6a52ed6d7afbad89c228f5d8c`，该提交在官方 `LawnchairLauncher/lawnchair` 仓库查不到；官方 15 Beta 3 记录的 revision `505dbc40e6154c05158b5d0271c45f6a885a411b` 正好是官方 `15-dev` 分支当时的头。

### 2. Lawnchair 本体的许可证是 Apache-2.0

- 官方 15-dev 分支 `LICENSE.txt`：**Apache License 2.0**。
  - 版权行：`Copyright (c) 2005-2008, The Android Open Source Project`、`Copyright (c) 2024, Lawnchair`
  - 源码头：`Licensed under the Apache License, Version 2.0`，并写有 `Modifications copyright 2021, Lawnchair`
- Apache-2.0 允许商业使用、修改、再分发，也允许在满足条件的前提下闭源分发，**不要求公开修改后的源码**。
- MuMu 主机 `licenses.txt` 里确实有 `# Lawnchair` 一节，包含 AOSP/Lawnchair 版权行和 Apache-2.0 正文。

因此：

> **仅凭“MuMu 修改并闭源分发了 Lawnchair 本体”，不能认定违反 GPL，因为 Lawnchair 15 本体是 Apache-2.0。** 但 MuMu 保留了应用名 `Lawnchair`、包名 `app.lawnchair` 又深度修改，可能另有商标/名称混淆问题；这是 Apache-2.0 第 6 条不授予商标权的另一个问题。

### 3. 反转：APK 里编进了 GPL-2.0-or-later 的 fuzzywuzzy

如果文章到这里就结束，结论会是“Lawnchair 没问题”。但继续翻了它的依赖清单，发现：

1. **Lawnchair 源码把它作为运行时依赖。**
   - `LawnchairLauncher/lawnchair` 的 `15-dev` 分支 `build.gradle` 中有：
     - `implementation libs.xdrop.fuzzywuzzy`
     - `licensee { allow(SpdxId.Apache_20); ...; allow(SpdxId.GPL_20_or_later) ... }`
   - `gradle/libs.versions.toml` 固定版本：`me.xdrop:fuzzywuzzy:1.4.0`。
2. **它是 GPL-2.0-or-later。**
   - 上游 `xdrop/fuzzywuzzy` 仓库的 `header.txt` 明确写：
     > “either version 2 of the License, or (at your option) any later version.”
   - Maven Central 的 POM 写的是 `GPL 2`；Lawnchair 的许可证清单同时列出 `GPL-2.0` 与 `GPL-2.0-or-later`。按上游 header 和 Lawnchair 的 `GPL_20_or_later` 允许项，可按 **GPL-2.0-or-later** 处理。
3. **MuMu 的 APK 确实包含它的代码。**
   - MuMu APK 的 `assets/licenses.json` 中有 `me.xdrop:fuzzywuzzy:1.4.0`，SPDX 标为 `GPL-2.0` / `GPL-2.0-or-later`。
   - 从上游 `fuzzywuzzy-1.4.0.jar` 中提取的独有字符串常量：
     - `(?ui)\W`（`DefaultStringFunction`）
     - `, index: `（`ExtractedResult` / `BoundExtractedResult`）
     - `, score: `（`ExtractedResult` / `BoundExtractedResult`）
   - 这些常量出现在 MuMu APK 的 `classes5.dex` 和 `classes3.dex`；官方 15 Beta 3 的 `classes4.dex`、`classes.dex` 中也有。结合依赖清单和 `implementation` 配置，可以确认 fuzzywuzzy 不是“只写在清单里”，其代码确实被打进了 APK。
4. **MuMu 的分发材料里没有它的源码或书面要约。**
   - MuMu 安装目录的 `licenses.txt` 中 `fuzzywuzzy` 出现 0 次。
   - APK 内没有任何 `fuzzy` 文件，也没有 `META-INF/licenses/fuzzywuzzy` 之类的源码/许可副本；只有 `assets/licenses.json` 的元数据。
   - 未发现 MuMu 公开修改版 Lawnchair 源码，也未发现 fuzzywuzzy 的源码要约。

### 4. 这到底算什么

- FSF 的许可证列表明确：**Apache-2.0 与 GPLv3 兼容，但与 GPLv2 不兼容**（<https://www.gnu.org/licenses/license-list.html#Apache2>）。
- fuzzywuzzy 是 GPL-2.0-or-later，因此可以通过选择 **GPLv3** 与 Lawnchair 的 Apache-2.0 部分组合。
- 按 FSF 对“链接形成组合作品”的解释，Lawnchair 应用直接链接/打包 fuzzywuzzy，属于一个组合作品；整个组合作品需要以 GPLv3 兼容方式分发，而不仅是 Apache-2.0。
- 这意味着：**即使 Lawnchair 本体是 Apache-2.0，只要 MuMu 把 Lawnchair 和 fuzzywuzzy 一起编译进 APK 再分发，MuMu 仍可能要按 GPLv3 提供整个组合（至少是 fuzzywuzzy 及其衍生部分）的对应源码。**
- 现有证据：MuMu 既修改了 Lawnchair、重签了 APK，又没有提供修改后的 Lawnchair 源码、fuzzywuzzy 的源码/许可副本/源码要约，以及组合构建的源码或书面要约。

**准确表述：MuMu 的 Lawnchair APK 涉嫌 GPL 源码义务缺失，问题来自它打包的 GPL-2.0-or-later 依赖 fuzzywuzzy，而不是 Lawnchair 本体的 Apache-2.0。**

### 5. 必须保留的边界

- 上述“整个 APK 成为 GPLv3 组合作品”是 FSF 式的严格解释，最终是否构成衍生作品、义务范围多大，需要律师结合具体链接方式判断；但 **fuzzywuzzy 自身是 GPL-2.0-or-later、代码确实在包内、MuMu 没有提供其源码**，这三点是清楚的。
- Lawnchair 上游的 `LICENSE.txt` 只写 Apache-2.0，却在构建中允许并打包 GPL-2.0-or-later 依赖；上游自己的许可证文件也没有把这一组合关系写清楚。MuMu 作为下游分发者，不能只看 `LICENSE.txt` 的 Apache-2.0 就当然免责。
- 本次确认了 MuMu APK 内含 fuzzywuzzy 代码，但没有反编译验证它是否在每个功能路径上被调用；即使某些类被 R8 保留但未实际执行，GPL 代码仍在分发物中。
- APK 是 Android 应用，fuzzywuzzy 被 R8 混淆，类名 `me/xdrop/fuzzywuzzy` 在 DEX 中不直接出现；上面的字符串常量是跨 APK 验证过的对应证据。

---

## 六、MuMu 的 Game Booster：GPLv2+ 的 traceroute 库

### 1. 系统 APK 里的 native 库

`com.mumu.acc`（应用标签 `Game Booster`，versionName 1.0.77，versionCode 77，系统 APK，29,876,123 字节）内，arm64-v8a 和 x86_64 两个 ABI 都打包了：

```text
libtraceroute.so
```

其中 x86_64 版本 70,128 字节，SHA-256 `31FE5AABA1582DEF31549A85419CD821AB9987C414A0F938747B21174F220A74`；arm64-v8a 版本 68,952 字节，SHA-256 `fe792e171ab09d8a59a5650315f97b548e2feb310fd8a5836f48d019b4646fd7`。

二进制里直接写着：

```text
Modern traceroute for Linux, version 2.1.0
Copyright (c) 2016  Dmitry Butskoy,   License: GPL v2 or any later
```

`libtraceroute.so` 在 DEX 字符串池中被引用，APK 的 `META-INF/CERT.SF` 也列出该库，说明它确实是被打包/引用的 native 库，不是无关文件。这不是“系统里恰好有个 traceroute 命令”：它是 MuMu 把 traceroute 源码编译成的 Android native 共享库，放在系统应用内，属于 MuMu 的分发物。

### 2. 许可证与源码情况

- 这是 **Modern traceroute for Linux 2.1.0** 的版权与许可证声明，许可证为 **GPL-2.0-or-later**。
- `com.mumu.acc.apk` 内：
  - `Dmitry`、`Modern traceroute`、`GPL v2` 只出现在 `libtraceroute.so` 内部；
  - 没有覆盖 traceroute 的 `LICENSE`/`COPYING`/`NOTICE`；
  - 许可证文件只有 3 个 AndroidX 的 `LICENSE.txt`（annotation / lifecycle）。
- MuMu 主机 `licenses.txt`：`traceroute`、`Dmitry Butskoy`、`Butskoy`、`GPL v2 or any later` 全部 0 次。
- 系统 `/system/etc/NOTICE.xml.gz`：只有一个属于 AOSP `iputils` 的 `/system/bin/traceroute6`，没有 `libtraceroute.so`、没有 Dmitry Butskoy；`vendor-NOTICE.xml.gz` 同样没有。
- 没有找到 MuMu 公开的 `libtraceroute.so` 源码、修改说明或书面源码要约。

### 3. 结论与边界

> `com.mumu.acc` 随系统 APK 分发了一个声明为 **GPLv2-or-later** 的 `libtraceroute.so`，而 MuMu 既没有在 APK/系统 NOTICE/主机许可证文件中提供该库的 GPL 声明和源码，也没有公开修改后的 Android 版本源码。**这是一条证据很直接的 GPLv2+ 合规缺口。**

边界：上游 `traceroute 2.1.0` 源码是公开的；如果 MuMu 完全未修改地编译它，理论上“上游源码”存在。但：

- 这里被编成 `.so`（不是上游原来的 CLI 程序），至少 Android 构建/适配代码需要在对应源码中提供；
- GPLv2 要求分发二进制时随附完整对应源码或有效书面要约，MuMu 没有在可见材料中提供；
- MuMu 也未把 traceroute 的 GPL 许可证文本列入其许可证清单。

因此更准确的表述是：**MuMu 分发了 GPLv2+ 的 traceroute 库，却未提供对应源码/要约，至少形式上不符合 GPLv2 第 3 条；除非 MuMu 能证明其 `.so` 与某个公开源码版本完全对应并另行给出有效源码渠道。**

---

## 七、其他 MuMu 自研系统应用：一堆“可疑”，但只有少数是 copyleft

为了不只盯着显眼的组件，我把 MuMu 自己的 7 个系统 APK 都拉下来扫了一遍。它们都用同一张 AOSP 测试证书签名：

| APK | 包名/标签 | 大小 | 主要第三方组件 | GPL/LGPL 结论 |
|---|---|---:|---|---|
| `com.mumu.acc.apk` | `com.mumu.acc` / Game Booster | 29,876,123 | Netty、protobuf、Sentry、Glide、OkHttp、Conscrypt、Jackson、traceroute | **发现 `libtraceroute.so` GPLv2+** |
| `com.mumu.store.apk` | MuMu 商店 | 19,159,519 | AndroidX Media3/ExoPlayer、RxJava、OkHttp、Retrofit、Glide、Sentry、Conscrypt | 未见 GPL/LGPL |
| `com.netease.mumu.cloner.apk` | 网易多开 | 8,424,839 | Sentry、OkHttp、Retrofit、Glide、OpenSSL 等 | 未见 GPL/LGPL 标记 |
| `com.mumu.shared.sdk.apk` | MuMuSDK | 2,133,617 | 主要是自研 SDK 代码 + 少量资源 | 未见 GPL/LGPL；无许可证文件 |
| `com.nemu.oaidmanager.apk` | OAID 管理 | 10,346,496 | Kotlin/AndroidX 等 | 未见 GPL/LGPL；无许可证文件 |
| `com.nemu.nlp.apk` | NEMU NLP | 58,988 | 很小，纯自研/封装 | 未见 GPL/LGPL；无许可证文件 |
| `nemu-vinput-pack.apk` | 输入法包（`com.sohu.inputmethod.sogou.chuizi`） | 25,201 | 仅 9 个 zip 条目、23 KB DEX | 未见 GPL/LGPL；无许可证文件 |

### 排除项：别把包装类当成 GPL 证据

- **`com.mumu.store` 的 FFmpeg 字符串不是证据**：那是 AndroidX Media3 的 `FfmpegAudioRenderer`/`FfmpegVideoRenderer` 包装类。APK 内没有 `libffmpegJNI.so`、`libavcodec`、`libavformat` 等 FFmpeg native 库，不能据此认定使用了 FFmpeg 代码。
- **`libLTc1NDU1NzU0.so` 不是 FFmpeg**：它是网易 xcrash 的字符串解密库（`Java_com_netease_xcrash_StringDecrept_decreptString`）。
- **`com.mumu.acc` DEX 里的一处 `GPL` 是二进制随机字节**，不是许可证声明；真正有 GPL 声明的是 `libtraceroute.so`。
- **`vendor/lib64/libcodec2_nemu_*.so` 没有发现 GPL 证据**：符号 `ih264d_*`、`ihevcd_*` 更像 AOSP 的 libavc/libhevc（Apache-2.0）体系；`GPL` 字样是二进制里随机字母组合，不构成许可证证据。
- **`nemuhotd` 链接 libcurl/BoringSSL/zlib/jsoncpp**（Apache/BSD/ISC 等宽松许可），**`libdivider2.so` 含 mbedTLS/protobuf**，本次未见 GPL 声明，不把它们列为 copyleft 问题。
- 主机侧 `avcodec-59.dll` 的构建字符串自报 `FFmpeg version n5.1`、`libavcodec license: LGPL version 2.1 or later`，未发现 `--enable-gpl`、`--enable-nonfree` 等标记，因此 Host 侧这个 FFmpeg 不是 GPL 构建；不能按 GPL 追责。

### 但有一个普遍问题：许可证文本/NOTICE 很不完整

- `com.mumu.acc.apk`：只有 3 个 AndroidX LICENSE.txt，没有 Netty、protobuf、Sentry、Glide、OkHttp、Conscrypt、Jackson 等库的许可证文本/NOTICE。
- `com.mumu.store.apk`：只有 `okhttp3/internal/publicsuffix/NOTICE`，没有 Media3/RxJava/Retrofit/Glide 等的许可证文本。
- `com.mumu.shared.sdk.apk`、`com.nemu.nlp.apk`、`com.nemu.oaidmanager.apk`、`nemu-vinput-pack.apk`：没有任何 LICENSE/NOTICE 文件。
- `com.netease.mumu.cloner.apk`：只有 OkHttp 的 public suffix NOTICE。

这些大量使用 Apache-2.0/MIT/BSD 组件；从静态 APK 看，MuMu 自己的系统应用普遍缺少第三方许可证文本/NOTICE。**这主要是 Apache/MIT 声明合规和“关于/开源许可”页面缺失的问题，不等于 GPL 违规；但说明 MuMu 的整体开源合规文本确实不完整。** 本次只做了静态 APK 检查，没有逐屏点击应用界面；若其 UI 或官网提供了许可证，应另算。

---

## 八、应用商店里的两个应用：Google Installer 与 RE 管理器

这一节是两个容易误判的对象。它们不是系统镜像预置，而是 **2026-12-31 19:36 由 MuMu 应用商店（`server-file-mumu-app-store`）安装的 `/data/app` 应用**。

### 1. Google Installer：没有发现 GPL，但不是 Google 官方安装器

- 包名：`com.nemu.googleinstaller`
- 版本：`12`（versionCode 32，minSdk/targetSdk 32）
- 大小：406,233 字节
- 签名：MuMu 使用的 AOSP 测试证书
- 无原生库，无 assets，只有一个 `classes.dex`（311,900 字节）

DEX 中实际定义 401 个类，除 12 个 `com.nemu.googleinstaller.*` 外，其余是：

| 包前缀 | 类数量 |
|---|---:|
| `org.apache.http.*` | 254 |
| `android.support.*` | 114 |
| `com.nemu.*` | 12 |
| `android.arch.lifecycle.*` | 11 |
| `androidx.versionedparcelable.*` | 5 |
| `org.apache.commons.*` | 5 |

这些是 Android Support Library / AndroidX / Apache HttpClient / Apache Commons（Codec、Logging），均为 **Apache-2.0** 组件。全 APK 扫描没有发现 GPL、LGPL、GNU General Public License 等字样。

但 APK 内：

- `META-INF` 只有 `MANIFEST.MF`、`CERT.SF`、`CERT.RSA`；
- 没有 `META-INF/ASL2.0`，没有 assets，没有任何许可证/NOTICE 文件，也没有 `Apache License` 文本。

因此：

- **Google Installer 本身没有发现 GPL/LGPL 问题；**
- 但它内含 Apache-2.0 组件而 APK 里没有任何许可证文本，若应用内/官网也没有另行展示，形式上存在 **Apache-2.0 再分发条件不完整**的轻微瑕疵；
- 不要把它夸大成 GPL 违规。

更有意思的是它的实际行为。DEX 中包含：

```text
https://api.mumu.nie.netease.com/api/toolbox/item/config/googleapp11.2_arm64_config
https://api.mumu.nie.netease.com/api/toolbox/item/config/googleapp11.2_config
https://api.mumu.nie.netease.com/api/toolbox/item/config/googleapp13.0_arm64_config
https://api.mumu.nie.netease.com/api/toolbox/item/config/googleapp13.0_config
https://api.mumu.nie.netease.com/api/toolbox/item/config/googleapp15.0_config
https://api.mumu.nie.netease.com/api/toolbox/item/config/googleapp6.0_config
googleapks11.2
com.google.android.gms
com.google.android.gsf
com.android.vending
chmod 644 /data/gms11/*/*.apk
chmod 755 /data/gms11/* /data/gms11/etc/*
cp -rf /data/gms11/etc /system
```

这说明它不是 Google 官方发布的安装器，而是 MuMu 自己编写并签名的 GMS 下载/安装工具，会从 MuMu 接口拉取 GMS 配置，再安装 Google 的闭源应用。

**从开源许可证角度没有 GPL 问题；真正的问题是 MuMu 是否有权再分发 Google Mobile Services（Google Play Services、Play Store 等）。** 这些是 Google 的闭源软件，受 Google 授权条款约束，不是 GPL/LGPL 问题。APK 里没有任何内容能证明 MuMu 获得了 Google 的再分发许可，但也不能仅凭 APK 证明它没有。

### 2. RE 管理器（Root Explorer）：别把 BusyBox 和 JCIFS 混在一起

- 包名：`com.speedsoftware.rootexplorer`
- 版本：`4.11.5`（versionCode 217，minSdk 14，targetSdk 31）
- 大小：4,349,763 字节
- 签名：`CN=Colin Speed, OU=Company, O=Speed Software, L=Dawlish, ST=Devon, C=UK`
- 无原生库；只有一个 `classes.dex`（6,942,092 字节）

#### 它没有打包 BusyBox

DEX 中有很多 BusyBox 字样：

```text
RootExplorerCode.CheckForBusyBox: Start / Finish
/sbin/busybox
/system/bin/busybox
/system/xbin/busybox
busyBoxInstalled
busyBoxPath
lsBusyBox
mountBusyBox
dfBusyBox
```

也有 `SuperSU`、`MAGISKSU` 等 root 管理器探测字符串。

但检查整个 APK：

- 没有 `lib/` 目录；
- 没有任何 ELF 文件（扫描 `\x7fELF` 魔数为 0）；
- assets 里只有 `offline.html` 和 `offlinepng.png`；
- 没有名为 busybox 的资产/资源二进制。

所以：**Root Explorer 自己并没有捆绑 BusyBox 二进制；它只是查找并调用 MuMu 系统里的 `/system/xbin/busybox` 等路径。** BusyBox 的 GPLv2 问题和许可误标问题，仍然属于 MuMu 系统镜像，不是 Root Explorer APK 直接分发的 GPL 代码。

另外，DEX 里最初看到的 11 处 `GPL` 字样，经上下文核对主要是 `GPLUS_*`（Google Plus 相关常量）以及 `ERROR_PLUGPLAY_*`（`PLUGPLAY` 里包含 `GPL` 子串）等误报，不是 GPL 许可证文本，也不是 GPL 代码证据。RE 管理器这一条应归到 LGPL/JCIFS，而不是 GPL/BusyBox。

#### 真正值得查的是 JCIFS 1.3.17（LGPL-2.1）

Root Explorer 支持 SMBv1，用的是 JCIFS。证据：

- DEX 中有 89 处不区分大小写的 `jcifs` 字符串，包括 `jcifs.smb.client.*` 属性、JCIFS 日志/错误消息、`JCIFS PROPERTIES`、`JCIFS-NameServiceClient` 等。
- APK 包含 JCIFS 的资源：
  - `jcifs/http/ne.css`（1,602 字节，SHA-256 `66a15e0c11880afd026b970c2dfd70235ab32c0039de95547d08f8d61e601788`）
  - `jcifs/util/mime.map`（6,086 字节，SHA-256 `7f099fa84a01430fc29d945435c2a3d6ad9065785944e15adcc8971cc364440c`）
- 从 Maven Central 下载 `jcifs:jcifs:1.3.17`，上面两个文件与 Root Explorer APK 中的同名文件**逐字节一致**。因此强烈表明内置的是 JCIFS 1.3.17。
- JCIFS 1.3.17 的 Maven POM 许可证声明：
  > `GNU Lesser General Public License, version 2.1`
  > <http://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt>
- 但 Root Explorer 的 APK 中：
  - `META-INF/ASL2.0` 是 Apache-2.0 文本；
  - 全包扫描 `LGPL`、`Lesser General`、`GNU Lesser` 均为 **0 次**；
  - 没有独立的 JCIFS 动态库/可替换模块，JCIFS 代码被混淆后编进 `classes.dex`；
  - 没有找到源码要约或可重新链接机制。

**判断：**

- JCIFS 是 LGPL-2.1。LGPL 允许闭源商业软件使用，但要求告知用户使用了 LGPL 库并附许可证声明，同时允许用户修改该库并能够用修改后的版本重新链接程序（通常通过动态库/共享库或提供 object code/重链接机制实现）。
- Root Explorer 是闭源应用，且 JCIFS 被编进同一个 DEX，没有看到可替换的 JCIFS 模块。**从技术形态看，存在 LGPLv2.1 合规风险：缺 LGPL 文本、缺可替换性安排。**
- 但不能直接下“必定违法”的结论：
  - Speed Software 可能持有 JCIFS 的商业授权/例外（公开 APK 中看不出来）；
  - LGPL 对 Java 类加载/链接的解释存在不同理解；
  - 应用内是否有“关于/开源许可”页面或官网是否有许可声明，本次只做了静态 APK 检查，没有逐屏点击。
- 准确表述：**RE 管理器 APK 包含 JCIFS 1.3.17（LGPL-2.1）代码，但包内只提供 Apache 文本、看不到 LGPL 文本和可替换/重链接安排；这是一个值得向 Speed Software 核实的 LGPL 合规疑点，不是 GPL 违规。**

Root Explorer 自身是闭源商业软件，没有 GPL/LGPL 开源义务（除内置第三方库外）；它的签名是官方 Speed Software 证书，MuMu 应用商店是否获得 Speed Software 的再分发授权，技术检查无法判断。如果 MuMu 商店把付费/商业应用免费分发而没有授权，这是商业版权问题，不是开源许可证问题。

---

## 九、网易版 Minecraft 1.21.11：不是“用了 NeoForge”，是“改了 NeoForge”

游戏目录下的版本信息：

```text
Minecraft    : 1.21.11
NeoForge     : 21.11.45
mainClass    : net.neoforged.fml.startup.Client
启动参数     : --fml.neoForgeVersion 21.11.45 --fml.mcVersion 1.21.11
```

关键文件：

```text
libraries/net/neoforged/fancymodloader/loader/10.0.36/loader-10.0.36.jar
```

### 1. 哈希对不上

`1.21.11.json` 里记录的官方 library：

```json
{
  "name": "net.neoforged.fancymodloader:loader:10.0.36",
  "downloads": {
    "artifact": {
      "url": "https://maven.neoforged.net/releases/net/neoforged/fancymodloader/loader/10.0.36/loader-10.0.36.jar",
      "sha1": "0f72ab4d3e755fe736829883d90430a281527aca",
      "size": 660602
    }
  }
}
```

实际安装的 JAR：

| | 官方 | 网易版 |
|---|---:|---:|
| 大小 | 660,602 | **703,884** |
| SHA-1 | `0f72ab4d3e755fe736829883d90430a281527aca` | `4a3fa446ee58c79b8cd7c9b2435a6dc53aa9c594` |
| SHA-256 | `5711bb95b45b421ada6e5f0f4600ac441c3509446178da5de927135f8bd6b0c9` | `88a76e928445865a715a0e9ae7a86327a3d6940ec48ec2d31a6adf881adb82d7` |

官方 JAR 通过代理从 NeoForged Maven 下载，SHA-1 和 `1.21.11.json` 记录一致。

### 2. 逐类对比

官方 360 个文件，网易版 391 个文件：

- 共同文件 360 个，其中 **44 个内容不同**；
- 仅网易新增 **31 个** class，全部是 `com/netease/mc/...`；
- 仅官方有：0 个。

44 个修改文件包括：

- **10 个官方 FML class**：
  - `ModuleClassLoader`、`ModuleClassLoader$ModuleInfo`
  - `TransformingClassLoader`、`TransformingClassLoader$1`
  - `FMLLoader`、`FMLLoader$DiscoveryResult`、`FMLLoader$LaunchContextAdapter`
  - `JarInJarDependencyLocator`、`JarInJarDependencyLocator$EmbeddedJarKey`、`JarInJarDependencyLocator$ModWithVersionRange`
- 4 个 `META-INF/services/*` 服务注册
- 28 个 `lang/*.json` 语言文件
- `log4j2.xml`
- `META-INF/MANIFEST.MF`

Manifest 里 `Git-Commit` 也不一样：官方是 `805fe3e7`，网易版是 `7bd1b274`（Build-Number 都是 10.0.36）。

新增的 `com/netease/mc/...` class 包括：

```text
com/netease/mc/coremod/CoreModManager
com/netease/mc/mod/network/common/ChaCha
com/netease/mc/mod/network/common/GameHost
com/netease/mc/mod/network/common/GameState
com/netease/mc/mod/network/common/Library
com/netease/mc/mod/network/socket/NetworkSocket
com/netease/mc/mod/network/message/request/MessageRequest
com/netease/mc/mod/network/message/reply/Reply
...
```

被改的官方 class 里也能看到对网易类的引用，例如：

```text
FMLLoader.class                     -> com/netease/mc/mod/network/common/Library
                                       com/netease/mc/mod/network/socket/NetworkSocket
TransformingClassLoader.class       -> initNetease
                                       com/netease/mc/coremod/CoreModManager
                                       netease.gameType
JarInJarDependencyLocator.class     -> NETEASE_VALIDATED_JIJ_CHECKSUMS
```

### 3. 许可证与结论

NeoForge 和 FancyModLoader 都是 **LGPL-2.1**（FancyModLoader 有少量例外）：

- <https://raw.githubusercontent.com/neoforged/NeoForge/1.21.x/LICENSE.txt>
- <https://raw.githubusercontent.com/neoforged/FancyModLoader/main/LICENSE.txt>

网易分发了修改后的 FancyModLoader 二进制，但在游戏目录、版本清单和公开搜索里都没有找到修改版的对应源码。**即使 NeoForge 官方源码在 GitHub 上公开，也只能覆盖“原版”；网易自己加的修改必须单独提供源码。**

所以 1.21.11 这边可以比较明确地说：**网易版 Minecraft 分发了修改过的 FancyModLoader，涉嫌违反 LGPL-2.1 的对应源码义务。**

---

## 十、网易版 Minecraft 1.12.2：Forge 是原版，改的是 LaunchWrapper

再看 1.12.2，结论完全不一样。

版本清单：`1.12.2-forge1.12.2-14.23.5.2768`。

### 1. Forge 本体与官方完全一致

游戏目录下的 Forge：

```text
libraries/net/minecraftforge/forge/1.12.2-14.23.5.2768/forge-1.12.2-14.23.5.2768.jar
```

| | 本地 | 官方 universal JAR |
|---|---:|---:|
| 大小 | 4,888,981 | 4,888,981 |
| SHA-1 | `ABEDFA019B4C84074CEC0233637245DB2A9E9A00` | 同左 |
| SHA-256 | `8CA9573CF67E2F314EFC3635D531933D9118B0C1F07C74553BF4A30B24103B37` | 同左 |

官方 JAR 从 `maven.minecraftforge.net` 下载后，哈希完全一致，Forge JAR 里也没有 `netease` 类。

**所以 1.12.2 的 Forge 本体没有被改。不能拿“Forge 被改”说它违反 LGPL。**

### 2. 被改的是 LaunchWrapper 1.12

```text
libraries/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.jar
```

| | 官方 | 网易版 |
|---|---:|---:|
| 大小 | 32,999 | **87,277** |
| SHA-1 | `111E7BEA9C968CDB3D06EF4632BF7FF0824D0F36` | `EC319FF0AB355F25565B2107A211DB26D2494186` |
| SHA-256 | `57F402B626D16CC2705BF2A37ADD7ADBB074F0CA3B3102FA6E23AA303DAE682F` | `C5950F24A833F82B536F9EFC8C92D01ECAACFD3877D3C0ECF9BF487FE16EB760` |

逐文件对比：

- 官方 20 个文件，网易版 58 个；
- 17 个共同文件，**5 个官方 class 被改**：
  - `Launch`
  - `LaunchClassLoader`
  - `LogWrapper`
  - `IndevVanillaTweakInjector`
  - `VanillaTweakInjector`
- 新增 41 个文件：
  - 38 个 `com/netease/...` class：`NeteaseMain`、`Encrption`、`ASMModParser`、`GameHost`、`NetworkSocket` 等
  - 3 个额外 launchwrapper 类：`LaunchClassLoader$1`、`LauncherPort`、`LauncherPortArray`
- 官方独有的 3 个 Log4j 配置（dtd/xsd）在网易版里没有。

另外扫描了游戏目录下 82 个 JAR：`mods` 里有 11 个网易 mod（防沉迷、皮肤、截图、联机等），但它们没有打包 `net/minecraftforge` 或 `net/minecraft/launchwrapper` 的 class；`authlib` 里只有一个 `netease.der` 证书文件。

### 3. 为什么这里不能叫“GPL 违规”

- Forge 1.12.2 是 LGPL-2.1，但 Forge 本体是官方原版，哈希完全一致。
- LaunchWrapper 是 Mojang 的 LegacyLauncher 项目：
  - 官方 POM：<https://libraries.minecraft.net/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.pom>
  - 官方仓库：<https://github.com/Mojang/LegacyLauncher>
  - 仓库里没有 LICENSE 文件，POM 里没有许可证声明，源码头也没有 GPL/LGPL 声明，`build.gradle` 里也没有许可证配置。
- 所以不能把 LaunchWrapper 直接当成 LGPL/GPL 代码来定性。更准确的说法是：**网易修改了 Mojang 的 LaunchWrapper 并分发修改版，且没找到修改版源码；这可能涉及 Mojang/Minecraft 的授权条款，但不是 GPL 违规证据。**

2017 年 LexManos 的发言和这次实测对得上：Forge 部分当时已公开源码“fine”，但“modified LaunchWrapper”未公开。不过两者的许可证性质不同。

---

## 十一、2017 年那场争议

- 2017-07-15，Forge issue [#4185](https://github.com/MinecraftForge/MinecraftForge/issues/4185) 出现。LexManos 说网易从未联系过他们，Forge 不认可、不支持网易。
- 2017-07-17，[网易官方公告](https://mc.163.com/news/update/2017/07/17/25511_700932.html)称 Forge 基于 LGPL v2.1，并已在 `github.com/MinecraftChina/Forge` 公开修改部分源码。
- 2017-07-18，LexManos 追加：承认 Forge 源码“so that parts fine”，但仍指出修改版 LaunchWrapper 没公开。
- 2026-07-29，又有人在 issue [#10871](https://github.com/MinecraftForge/MinecraftForge/issues/10871) 反映网易账号/仓库似乎被删、仓库自 2017 年后未更新。LexManos 回复“There is nothing we can do about NetEase…”，随后关闭。
- 本次实测：`github.com/MinecraftChina/Forge` 和 `github.com/MinecraftChina` 都是 404。

这里要严谨：**删 GitHub 仓库本身不自动等于违约**。LGPL 要求的是对收到二进制的用户提供对应源码（或有效要约）；如果网易还在分发修改版二进制却没有源码渠道，那才是持续问题。而 1.21.11 的 FancyModLoader 修改，是新加的证据。

---

## 十二、汇总：哪些是硬证据，哪些只是疑点

| 对象 | 事实 | 技术判断 | 性质 |
|---|---|---|---|
| MuMu / Windows VirtualBox | 修改版 VirtualBox 7.2.4；提供 `NEMUVBox-7.2.4.7z`，但源码包找不到二进制中的 NEMU 符号，版本时间线也对不上 | GPLv3 对应源码不完整/不对应 | 强证据 |
| MuMu / Android 客体 VirtualBox | `/vendor/bin/nemuVM-nemu-service`、`nemuVM-nemu-control` 是 MuMuVMM 化 VirtualBox 代码；公开源码包不含 `muvm6box`、`MUMUVMM`、`MuMuVMM` 或对应构建树 | GPLv3 源码覆盖缺失 | 强证据 |
| MuMu / Linux 内核 | 6.1.90 客体内核含 KernelSU、NEMU 改动；`CONFIG_KSU=y`；公开材料没有内核/KernelSU 源码链接 | GPLv2 + GPLv3 源码义务缺失 | 强证据 |
| MuMu / BusyBox | 基础镜像带 BusyBox 1.22.1 bionic（GPLv2）；NOTICE 标成 Apache-2.0；主机许可证无记录；无源码链接 | GPLv2 源码义务缺失 + 许可误标 | 强证据（上游源码公开，需证明完全对应并给出有效渠道） |
| MuMu / Lawnchair + fuzzywuzzy | Lawnchair 本体 Apache-2.0；APK 内含 GPL-2.0-or-later 的 fuzzywuzzy 代码；无对应源码 | 至少 fuzzywuzzy 源码缺失；严格解释下组合 APK 可能受 GPLv3 约束 | 较强，但组合作品范围需法律判断 |
| MuMu / Game Booster | `libtraceroute.so` 是 Modern traceroute 2.1.0，GPLv2+；APK 只有 AndroidX 许可证；无源码/要约 | GPLv2+ 源码义务缺失 | 强证据（上游源码公开，但 Android `.so` 修改/构建未公开） |
| 网易 Minecraft 1.21.11 | FancyModLoader loader 被改：44 个官方文件变化、新增 31 个 `com/netease` class；未找到修改版源码 | LGPL-2.1 对应源码义务缺失 | 强证据 |
| 网易 Minecraft 1.12.2 | Forge 本体与官方 JAR 完全一致；LaunchWrapper 1.12 被改 | 不能按 GPL 定性；是 Mojang LegacyLauncher 的修改/分发问题 | 许可性质不同 |
| Root Explorer / RE 管理器 | 闭源商业应用，官方 Speed Software 签名；未打包 BusyBox；内置 JCIFS 1.3.17（LGPL-2.1），APK 只有 Apache 文本 | LGPL-2.1 声明/可替换性疑点 | 潜在 LGPL 问题，需核实商业例外/官方声明 |
| Google Installer | MuMu 自制 GMS 安装器；包内全是 Apache-2.0 组件，未发现 GPL；APK 无许可证文本；从 MuMu API 下载 GMS | Apache 声明不完整；Google 闭源软件再分发授权问题 | 不是 GPL 问题 |
| MuMu 其他自研 APK | 7 个系统 APK 中其余未发现 GPL/LGPL；但普遍缺 Apache/MIT 许可证文本 | 主要是许可证声明不完整 | 不是 copyleft 证据 |

**一句话总结：**

- **MuMu**：VirtualBox（host + guest）、Linux 内核、BusyBox、Lawnchair 里的 fuzzywuzzy、Game Booster 的 traceroute，构成了多条 GPL/LGPL 源码义务缺口；同时还有大量 Apache/MIT 声明不完整。
- **网易版 Minecraft 1.21.11**：FancyModLoader 被改，LGPL-2.1 对应源码缺失，证据较强。
- **网易版 Minecraft 1.12.2**：Forge 原版，LaunchWrapper 被改；不能按 GPL 定性。
- **RE 管理器**：JCIFS LGPL-2.1 有合规疑点；它自己的 BusyBox 是被误伤的。
- **Google Installer**：没有 GPL 证据；核心问题是 Apache 声明缺失和 Google 闭源软件的再分发授权。

---

## 十三、可复现的取证路径

这次没有反汇编，也没有修改任何文件，主要靠：

1. **哈希对比**：对比本地 JAR/APK/二进制与官方 JAR、官方 release 的 SHA-256/SHA-1；
2. **ZIP/JAR/APK 清单对比**：用 Python `zipfile` 逐文件读 SHA-256，统计 common/changed/only；
3. **DEX/ELF 字符串扫描**：对二进制、JAR、DEX、资源文件做只读扫描；用 `readelf`、`strings` 查 ELF 依赖、符号和许可证/源码路径；
4. **官方原版下载**：从 NeoForged Maven、Forge Maven、Mojang libraries、GitHub release、Maven Central 下载原版对照；
5. **源码包检索**：对 MuMu 公开的 `NEMUVBox-7.2.4.7z` 解压后全量文本检索；
6. **保留版本信息**：版本 JSON、manifest、PDB 路径、PE 时间戳、`/proc/config.gz`、DEX class_defs 统计。

关键官方地址：

- NeoForge FancyModLoader loader 10.0.36：<https://maven.neoforged.net/releases/net/neoforged/fancymodloader/loader/10.0.36/loader-10.0.36.jar>
- Forge 1.12.2-14.23.5.2768 universal：<https://maven.minecraftforge.net/net/minecraftforge/forge/1.12.2-14.23.5.2768/forge-1.12.2-14.23.5.2768-universal.jar>
- LaunchWrapper 1.12：<https://libraries.minecraft.net/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.jar>
- Mojang LegacyLauncher：<https://github.com/Mojang/LegacyLauncher>
- MuMu 修改版 VirtualBox 源码：<https://a11.gdl.netease.com/NEMUVBox-7.2.4.7z>
- Lawnchair 15-dev LICENSE：<https://github.com/LawnchairLauncher/lawnchair/blob/15-dev/LICENSE.txt>
- Lawnchair 15-dev build.gradle：<https://github.com/LawnchairLauncher/lawnchair/blob/15-dev/build.gradle>
- fuzzywuzzy 许可证头：<https://github.com/xdrop/fuzzywuzzy/blob/master/header.txt>
- 上游 BusyBox bionic 移植：<https://github.com/tpruvot/android_external_busybox>
- JCIFS 1.3.17 POM：<https://repo1.maven.org/maven2/jcifs/jcifs/1.3.17/jcifs-1.3.17.pom>
- FSF 许可证兼容性列表：<https://www.gnu.org/licenses/license-list.html#Apache2>

## 十四、最后说一句

我不是 FancyModLoader、Forge、VirtualBox 或这些上游项目的版权人，也不打算去打官司。把这些写出来，是给社区留一份可复现的参考：如果哪天版权人、微软/Mojang 或愿意维权的开发者要用，至少不用从零开始查。

对 EasyDroid 来说，更实际的做法是把 GPLv3、源码要约、第三方声明、镜像里的内核/KernelSU 源码都做好。这次核查也给我自己提了个醒：**应用层许可证不等于 APK 里所有代码的许可证；上游写 Apache-2.0，也不代表打包进去的传递依赖都是 Apache-2.0。** SBOM 和依赖许可证扫描必须覆盖 native 库、DEX 内嵌库和构建时依赖，不能只盯着项目根目录那个 `LICENSE`。

> 本文是技术核查，不构成法律意见。所有哈希、版本号基于 2026-12-25 至 2026-12-31 的安装与在线设备状态；如果官方后续补充了源码渠道，以官方为准。
