# Pixel Preview：VS Code 图片预览

[English](README.md)

在 VS Code 里直接看相机 RAW 和其他图片格式，支持 **Remote SSH**。图片在哪台机器上，就在哪台机器解码。远程打开 RAW 时，只把渲染好的预览图传到编辑器，不传原文件。

- **快速预览**：优先读取相机内嵌图；没有合适的内嵌图时，进行缩小解码。预览图输出为 WebP，长边不超过 2048 像素。
- **原始像素**：按需解码全尺寸。点 **1:1**，即可按一个图像像素对应一个屏幕像素来检查细节。
- **只读**：不改原图、不后台扫目录、不收集遥测。每个扩展宿主同时只运行一个解码任务；隐藏标签页时会取消解码并释放全尺寸预览。

## 安装

需要 **VS Code 1.85 或更新版本**，以及图片所在机器上的 **Python 3.12 或 3.13**。首版已在 macOS 客户端连接 x86-64 Ubuntu 的环境里实测；其他平台取决于是否有可用的解码器 wheel。

1. 从 GitHub [v0.1.0](https://github.com/W-M-R/pixel-preview-vscode/releases/tag/v0.1.0) 下载 [`pixel-preview-0.1.0.vsix`](https://github.com/W-M-R/pixel-preview-vscode/releases/download/v0.1.0/pixel-preview-0.1.0.vsix)。
2. 如果用 **Remote SSH**，先在 VS Code 连接远程主机，再在命令面板执行 **Extensions: Install from VSIX…**，选择下载的文件，并在扩展面板确认它出现在 SSH 主机下。如果看的是本机图片，就在本地窗口安装。
3. 在**图片所在的机器**运行以下命令。Remote SSH 用远端终端，不是本机 Mac 终端。以下步骤不需要 `sudo`；Ubuntu 若缺少 `venv`，请先安装相应的 Python venv 软件包或联系管理员。

   ```sh
   VENV="$HOME/.local/share/pixel-preview/venv"
   python3 -I -m venv "$VENV"
   "$VENV/bin/python" -I -m pip install --only-binary=:all: \
     -r https://raw.githubusercontent.com/W-M-R/pixel-preview-vscode/v0.1.0/requirements.txt
   ```

4. 在 VS Code 文件资源管理器点开 `.DNG`、`.ARW`、`.HEIC` 等文件。如果文件已经在其他编辑器中打开，右键编辑器标签，选 **Reopen Editor With… → Pixel Preview**。安装后找不到扩展时，可执行 **Developer: Reload Window**。

## 格式与操作

| 打开方式 | 格式 |
| --- | --- |
| 默认使用 Pixel Preview | DNG、ARW、CR2、CR3、NEF、NRW、RAF、ORF、RW2、PEF 等 RAW；以及 HEIC/HEIF、HIF、AVIF、TIFF、JPEG XL、JPEG 2000、PSD、TGA、ICO、DDS、Netpbm、ICNS、QOI |
| 保留原查看器，可手动切换 | JPEG、PNG、WebP、BMP、GIF、SVG |

RAW 机型与压缩变体支持以 [LibRaw](https://www.libraw.org/supported-cameras) 为准。PSD 只显示文件里的合成图；GIF 可播放，其他多帧格式只显示首帧。SVG 按图片显示，不执行脚本。

点 **原始像素 → 1:1** 查看全尺寸细节。图片区域获得焦点后，`0` 适合窗口，`1` 切到 1:1，`+` / `−` 缩放，方向键平移。也可以拖动图片，或双击在适合窗口和 1:1 之间切换。解码耗时见 **视图 → 输出 → Pixel Preview**。

## 实测性能与限制

在一台 x86-64 Ubuntu 主机上实测。下面的耗时和内存仅指解码进程，不含 SSH 传输和 VS Code 渲染。

| 样片 | 快速预览 | 解码峰值内存 | 预览文件大小 | 原始像素 |
| --- | ---: | ---: | ---: | --- |
| DJI DNG | 0.13 秒 | 43 MiB | 105 KiB | 8192 × 4608 |
| Sony ARW | 0.52 秒 | 104 MiB | 317 KiB | 7028 × 4688 |

没有合适的内嵌图时，首次预览可能更慢。这两张的全尺寸解码约 1.7–2.4 秒，解码峰值约 449–501 MiB，因此不会自动加载。原始像素模式上限是 **6400 万像素**、单边 **12,000 像素**。RAW 会渲染为 sRGB，并以高质量 4:4:4 JPEG 传输，其他解码图片使用 PNG；这里的全尺寸指像素尺寸，不代表无损保留 RAW 数据、原始位深或 HDR。

## 构建与测试

从源码目录执行（需要 Node.js 20+ 和系统 `zip`）：

```sh
npm test
node --check media/preview.js
node build-vsix.js
```

VSIX 会生成到项目根目录。安装 Python 解码依赖后，也可以运行下面的格式测试（测试图片由脚本生成）：

```sh
"$HOME/.local/share/pixel-preview/venv/bin/python" -I test/decoder_smoke.py
```

反馈问题时请提供 VS Code 版本、扩展宿主的系统与架构、图片格式或相机型号。请勿附上私人照片、EXIF 或远程文件路径。
