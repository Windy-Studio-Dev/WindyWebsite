---
title: "开源协议不是装饰：我核查了 MuMu 与网易版 Minecraft 的 GPL 合规"
date: 2026-12-25
description: "从 MuMu 的 VirtualBox 源码包对不上二进制，到网易 1.21.11 的 FancyModLoader 被改、1.12.2 的 Forge 原版但 LaunchWrapper 被改——一次只读、可复现的开源合规核查。"
tags: ["开源合规", "GPL", "Minecraft", "NeoForge", "MuMu", "crosvm"]
category: blog
---

> 这不是一篇“维权檄文”，也不是法律意见，只是一次技术核查的记录。
>
> 起因很偶然：我在给 EasyDroid 做许可证梳理时，顺手看了看 MuMu 模拟器。结果越查越深：VirtualBox、Linux 内核、Forge、NeoForge、LaunchWrapper……最后变成了一份跨三个产品的 GPL 合规核查。
>
> 结论先说：**MuMu 和网易版 Minecraft 1.21.11 都有可复现的 GPL/LGPL 源码义务缺口；1.12.2 则是 Forge 原版、LaunchWrapper 被改，法律性质不一样。**

## 一、为什么要查

EasyDroid 第一方代码选择了 **GPL-3.0-or-later**，虚拟化后端用 **crosvm（BSD-3-Clause）**，AOSP 定制按 **Apache-2.0**。既然自己吃开源这碗饭，就想确认一下：那些用开源组件做商业模拟器/客户端的公司，到底有没有按规矩来。

核查方法一直很克制：**只读**。不修改安装、不注入进程、不反编译完整逻辑，只做哈希、版本元数据、ZIP/JAR 清单和字符串级别的检查。所有结论都尽量给出可复现的路径和数值。

## 二、MuMu：确实用了 VirtualBox，但源码包对不上

### 1. 安装包里有什么

本机安装的是 MuMu 模拟器 **6.8.25.0**（Android 15 镜像）。在 `nx_device\15.0\hypervisor` 里能看到一整套 VirtualBox 组件：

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

所有 VirtualBox 二进制的 PDB 路径都指向同一个构建目录：

```text
F:\gitlab-runner-builds\nemu-vbox7-source-code\20260702\out\win.amd64\release\obj\...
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

**源码包里的 NetEase 改动并不包含当前二进制中的全部 NEMU 逻辑。** 它可能是版本不对应，也可能是只公开了部分修改。GPLv3 要求的是生成该二进制的完整 Corresponding Source，不是任意一份 7.2.4 源码。

### 4. 更硬的缺口：Linux 内核源码

MuMu 的 Android 15 镜像在：

```text
D:\Program Files\Netease\MuMu\nx_device\15.0\vms\MuMuPlayer-15.0-base\system.vdi
```

用 7-Zip 打开可以看到 MBR 分区；其中 `2.img` 是 ext4 的 boot 分区，里面有一个 12,362,752 字节的 `kernel`。它的 banner 是：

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

也就是说，这是带 **KernelSU** 和 **NEMU/MuMu 改动**的定制 Linux 内核。Linux 内核是 **GPLv2**，KernelSU 是 **GPLv3**。

但 `licenses.txt` 里虽然有 Linux 的 GPL-2.0 文本和 KernelSU 的 GPL-3.0 文本，整份文件 **只有 5 个源码链接，全部是 NEMU VirtualBox 压缩包**，没有任何 Linux 内核或 KernelSU 的源码链接。安装目录、官网 sitemap、公开搜索里也没找到。

所以 MuMu 这条线是：

- VirtualBox：**有源码包，但不完整/不对应**；
- Linux 内核：**分发了修改版二进制，但公开材料中没有源码渠道**。

## 三、网易版 Minecraft 1.21.11：不是“用了 NeoForge”，是“改了 NeoForge”

网易版 1.21.11 的游戏目录：

```text
D:\netease_minecraft_neoforge
```

版本信息：

```text
Minecraft    : 1.21.11
NeoForge     : 21.11.45
mainClass    : net.neoforged.fml.startup.Client
启动参数     : --fml.neoForgeVersion 21.11.45 --fml.mcVersion 1.21.11
```

关键文件：

```text
libraries\net\neoforged\fancymodloader\loader\10.0.36\loader-10.0.36.jar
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

## 四、1.12.2：Forge 是原版，改的是 LaunchWrapper

再看 1.12.2，结论完全不一样。

目录：

```text
D:\MCLDownload\Game\.minecraft
```

版本清单：`1.12.2-forge1.12.2-14.23.5.2768`。

### 1. Forge 本体与官方完全一致

本地 Forge：

```text
libraries\net\minecraftforge\forge\1.12.2-14.23.5.2768\forge-1.12.2-14.23.5.2768.jar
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
libraries\net\minecraft\launchwrapper\1.12\launchwrapper-1.12.jar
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

另外扫描了 `.minecraft` 下 82 个 JAR：`mods` 里有 11 个网易 mod（防沉迷、皮肤、截图、联机等），但它们没有打包 `net/minecraftforge` 或 `net/minecraft/launchwrapper` 的 class；`authlib` 里只有一个 `netease.der` 证书文件。

### 3. 为什么这里不能叫“GPL 违规”

- Forge 1.12.2 是 LGPL-2.1，但 Forge 本体是官方原版，哈希完全一致。
- LaunchWrapper 是 Mojang 的 LegacyLauncher 项目：
  - 官方 POM：<https://libraries.minecraft.net/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.pom>
  - 官方仓库：<https://github.com/Mojang/LegacyLauncher>
  - 仓库里没有 LICENSE 文件，POM 里没有许可证声明，源码头也没有 GPL/LGPL 声明，`build.gradle` 里也没有许可证配置。
- 所以不能把 LaunchWrapper 直接当成 LGPL/GPL 代码来定性。更准确的说法是：**网易修改了 Mojang 的 LaunchWrapper 并分发修改版，且没找到修改版源码；这可能涉及 Mojang/Minecraft 的授权条款，但不是 GPL 违规证据。**

2017 年 LexManos 的发言和这次实测对得上：Forge 部分当时已公开源码“fine”，但“modified LaunchWrapper”未公开。不过两者的许可证性质不同。

## 五、2017 年那场争议

- 2017-07-15，Forge issue [#4185](https://github.com/MinecraftForge/MinecraftForge/issues/4185) 出现。LexManos 说网易从未联系过他们，Forge 不认可、不支持网易。
- 2017-07-17，[网易官方公告](https://mc.163.com/news/update/2017/07/17/25511_700932.html)称 Forge 基于 LGPL v2.1，并已在 `github.com/MinecraftChina/Forge` 公开修改部分源码。
- 2017-07-18，LexManos 追加：承认 Forge 源码“so that parts fine”，但仍指出修改版 LaunchWrapper 没公开。
- 2026-07-29，又有人在 issue [#10871](https://github.com/MinecraftForge/MinecraftForge/issues/10871) 反映网易账号/仓库似乎被删、仓库自 2017 年后未更新。LexManos 回复“There is nothing we can do about NetEase…”，随后关闭。
- 本次实测：`github.com/MinecraftChina/Forge` 和 `github.com/MinecraftChina` 都是 404。

这里要严谨：**删 GitHub 仓库本身不自动等于违约**。LGPL 要求的是对收到二进制的用户提供对应源码（或有效要约）；如果网易还在分发修改版二进制却没有源码渠道，那才是持续问题。而 1.21.11 的 FancyModLoader 修改，是新加的证据。

## 六、可复现的取证路径

这次没有反汇编，也没有修改任何文件，主要靠：

1. **哈希对比**：`Get-FileHash -Algorithm SHA256`，对比本地 JAR 与官方 JAR；
2. **ZIP/JAR 清单对比**：用 Python `zipfile` 逐文件读 SHA-256，统计 common/changed/only；
3. **字符串扫描**：对二进制和源码包做全量文本检索；
4. **官方原版下载**：通过代理从 NeoForged Maven / Forge Maven / Mojang libraries 下载原版；
5. **保留版本信息**：版本 JSON、manifest、PDB 路径、PE 时间戳。

关键官方地址：

- NeoForge FancyModLoader loader 10.0.36：<https://maven.neoforged.net/releases/net/neoforged/fancymodloader/loader/10.0.36/loader-10.0.36.jar>
- Forge 1.12.2-14.23.5.2768 universal：<https://maven.minecraftforge.net/net/minecraftforge/forge/1.12.2-14.23.5.2768/forge-1.12.2-14.23.5.2768-universal.jar>
- LaunchWrapper 1.12：<https://libraries.minecraft.net/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.jar>
- MuMu 修改版 VirtualBox 源码：<https://a11.gdl.netease.com/NEMUVBox-7.2.4.7z>

## 七、结论

| 对象 | 事实 | 技术判断 |
|---|---|---|
| MuMu（VirtualBox） | 用了修改版 VirtualBox 7.2.4；提供了 `NEMUVBox-7.2.4.7z`，但全量源码中找不到二进制里的 NEMU 符号 | GPLv3 对应源码不完整/不对应 |
| MuMu（内核） | 分发了修改版 Linux 6.1.90（含 KernelSU、NEMU），公开材料中没有内核源码链接 | GPLv2/GPLv3 源码义务缺失 |
| 网易 Minecraft 1.21.11 | FancyModLoader loader JAR 被改：44 个官方文件变化、新增 31 个 `com/netease` class；未找到修改版源码 | LGPL-2.1 对应源码义务缺失，证据较强 |
| 网易 Minecraft 1.12.2 | Forge 本体与官方 JAR 完全一致；LaunchWrapper 1.12 被改 | 不能按 GPL 定性；是 Mojang LegacyLauncher 的修改/分发问题 |

**最后说一句：** 我不是 FancyModLoader 或 Forge 的版权人，也不打算去打官司。把这些写出来，是给社区留一份可复现的参考：如果哪天版权人、微软/Mojang 或愿意维权的开发者要用，至少不用从零开始查。对 EasyDroid 来说，更实际的做法是把 GPLv3、源码要约、第三方声明、镜像里的内核/KernelSU 源码都做好——让想“白嫖”的人至少在许可证上过不去。

> 本文是技术核查，不构成法律意见。所有哈希、版本号基于 2026-12-25 本机安装状态；如果官方后续补充了源码渠道，以官方为准。
