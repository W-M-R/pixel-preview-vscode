# Pixel Preview for VS Code

[简体中文](README.zh-CN.md)

Open camera RAW and other image formats directly in VS Code, including in **Remote SSH** workspaces. Pixel Preview decodes images on the machine that stores them. In Remote SSH, only the rendered preview is sent to the editor, not the original RAW file.

- **Quick Preview** uses a camera's embedded preview when available and large enough. Otherwise, it decodes a reduced image. The rendered WebP fits within 2048 × 2048 px.
- **Original Pixels** decodes at full spatial resolution on demand. Use **1:1** to inspect detail at one image pixel per display pixel.
- **Read-only:** no changes to source files, no background directory scan, and no telemetry. One decode runs at a time per extension host. Hiding an editor cancels its decode and discards its full-size preview.

## Install

You'll need **VS Code 1.85+** and **Python 3.12 or 3.13** on the machine that hosts the images. The first release was tested with a macOS client and an x86-64 Ubuntu Remote SSH host. Other platforms depend on decoder wheel availability.

1. Download [`pixel-preview-0.1.0.vsix`](https://github.com/W-M-R/pixel-preview-vscode/releases/download/v0.1.0/pixel-preview-0.1.0.vsix) from the [GitHub release](https://github.com/W-M-R/pixel-preview-vscode/releases/tag/v0.1.0).
2. For **Remote SSH**, connect to the host in VS Code first. Run **Extensions: Install from VSIX…** from the Command Palette, select the downloaded file, and verify that Pixel Preview appears under the SSH host in the Extensions view. For a local folder, install it in a local VS Code window instead.
3. On the machine that hosts the images, run the following in a terminal. Use the remote terminal for Remote SSH, not your local Mac terminal. No `sudo` is needed for these steps. On Ubuntu, if `venv` is unavailable, install the Python venv package first or ask your administrator.

   ```sh
   VENV="$HOME/.local/share/pixel-preview/venv"
   python3 -I -m venv "$VENV"
   "$VENV/bin/python" -I -m pip install --only-binary=:all: \
     -r https://raw.githubusercontent.com/W-M-R/pixel-preview-vscode/v0.1.0/requirements.txt
   ```

4. Open a `.DNG`, `.ARW`, `.HEIC`, or another supported file from the VS Code Explorer. If an image is already open in another editor, use **Reopen Editor With… → Pixel Preview** in the editor tab's context menu. If the extension does not appear immediately after installation, run **Developer: Reload Window**.

## Formats

| Open with Pixel Preview by default | Formats |
| --- | --- |
| Camera RAW | DNG, ARW, CR2, CR3, NEF, NRW, RAF, ORF, RW2, PEF, and [other LibRaw formats](https://www.libraw.org/supported-cameras) |
| Other images | HEIC/HEIF, HIF, AVIF, TIFF, JPEG XL, JPEG 2000, PSD, TGA, ICO, DDS, Netpbm, ICNS, QOI |
| Optional via **Reopen Editor With…** | JPEG, PNG, WebP, BMP, GIF, SVG |

Camera model and compression variant support depend on LibRaw. PSD shows the flattened composite when present. GIF animates; other multi-frame images show only the first frame. SVG is rendered as an image, without executing scripts. The standard VS Code editor remains the default for common image types in the last row.

## Viewing controls

| Action | Control |
| --- | --- |
| Fit in the editor | **Fit** or `0` |
| Inspect at 1:1 | **1:1** or `1`; double-click the image to switch between Fit and 1:1 |
| Zoom | `+` / `−` |
| Pan | Drag, use the scrollbars, or press the arrow keys |
| Load full resolution | **Original Pixels**, then **1:1** if you want to inspect individual pixels |

Keyboard shortcuts apply when the image area has focus. Open **View → Output** and select **Pixel Preview** for decoder timings and preview sizes.

## Performance and limits

Measured on one Ubuntu x86-64 host with a DJI DNG and Sony ARW. Timings and memory are for the decoder process, not SSH transfer or the VS Code renderer. These are examples, not performance guarantees.

| Sample | Quick Preview | Decoder peak RSS | Preview transfer size | Original Pixels |
| --- | ---: | ---: | ---: | --- |
| DJI DNG | 0.13 s | 43 MiB | 105 KiB | 8192 × 4608 |
| Sony ARW | 0.52 s | 104 MiB | 317 KiB | 7028 × 4688 |

- A reduced RAW decode can be slower when there is no usable embedded preview. Full-size decoding of these two files took about 1.7–2.4 s and peaked at about 449–501 MiB of decoder memory. It's opt-in so normal browsing stays lightweight.
- **Original Pixels** is capped at **64 MP** and **12,000 px** per edge. RAW is rendered to sRGB with camera white balance and sent as high-quality 4:4:4 JPEG; other decoded images use PNG. Full resolution refers to pixel dimensions, not lossless RAW, original bit depth, or HDR fidelity.
- The extension loads only the current image on demand. Small encoded previews can be reused while tabs remain open; closing the editor deletes its generated files. Rendered previews omit source metadata; GIF and SVG are passed through unchanged to preserve native display.

## Build and test

Run from a source checkout (Node.js 20+ and the system `zip` command):

```sh
npm test
node --check media/preview.js
node build-vsix.js
```

The extension has no npm runtime dependencies. The build writes a `.vsix` in the project root. With the decoder environment installed, run the format smoke tests using generated fixtures:

```sh
"$HOME/.local/share/pixel-preview/venv/bin/python" -I test/decoder_smoke.py
```

When reporting a decode problem, include your VS Code version, the extension host OS and architecture, and the format or camera model. Avoid attaching private images, EXIF data, or remote filesystem paths.
