# LogoMock 1.1.0 · 印标工作台

在 Windows 电脑上制作客户确认图，并按客户选定的历史版本导出生产文件。产品图、Logo、草稿和版本记录都保存在本机。

[下载 Windows x64 便携包](https://github.com/joelam-byte/logomock/releases/tag/v1.1.0) · [版本更新记录](CHANGELOG.md) · [安装与使用说明](docs/安装与使用说明.txt) · [产品路线图](ROADMAP.md)

## 首次运行与升级

1. 在发布页下载 **LogoMock-v1.1.0-Windows-x64.zip**，完整解压到可写目录。保留 LogoMock 文件夹内的 `_internal`，双击 **LogoMock.exe**。无需另装 Python。
2. 分析矢量文件和导出生产 PDF 需要单独安装 [Inkscape](https://inkscape.org/release/)。本版用 1.4.4 验证。若工作台未识别，请在设置中填写 `C:\Program Files\Inkscape\bin\inkscape.exe` 或实际安装路径。
3. 运行时保留控制窗口。浏览器通过本机地址 `127.0.0.1` 访问工作台。退出前确认草稿已保存。

**从旧版升级**时，关闭程序并备份旧版的 `projects` 文件夹。把新版解压到新目录，首次启动前将备份复制到新版 EXE 旁。若目标已有任务，请先分别备份，避免覆盖同名任务。使用自定义数据目录时，可继续用 `--data-dir` 指定原目录。

## 从产品图到客户确认图

1. 从顶部新建或打开任务。导入 PNG、JPG、JPEG 或 WebP 产品图，框出产品范围，填写实物宽度（毫米），锁定产品框。
2. 导入 Logo 并分析。矢量稿支持 SVG、PDF、启用了 PDF 兼容选项的 AI。多页原稿按页选择，完整框入所需图形，可追加、按 Alt 框选扣除或在选择窗口撤销。留意底色和尺寸标注是否混入预览。
3. 按需要填写印刷宽度或高度，也可以采用可识别的原稿选区尺寸。客户只标注局部宽度时，在右侧选中该部分并输入尺寸，软件按比例换算整体。请核对客户标注。
4. 绘制印标区域或复用产品框，锁定区域后放置 Logo。用画布拖动或输入距左、距右、距顶、距底的毫米数定位。修改一边时另一边联动，调整尺寸时保留左、底边距。
5. 点击 **生成客户确认图**。工作台显示版号并保持编辑状态，点击 **打开文件夹** 查看结果。每次生成一张带 Logo 宽高的 PNG，保存在 `projects/<任务名>/output/customer-confirmations/`。继续修改并生成即可建立下一版。

草稿自动保存，工作台没有全局撤销。编辑草稿不会改动已存档版本。通过 **版本记录 → 从此版本继续编辑** 可恢复旧版，确认后将替换当前草稿。

## 交付生产文件

在版本记录中选中客户确认的矢量版本，导出 1∶1 尺寸稿 PDF、SVG 和印刷定位 PNG。定位图标注宽、高及两个方向的最近边距。PNG、JPG、JPEG、WebP 格式的 Logo 仅支持客户确认图和版本存档。

**白色 Logo 制稿**时，SVG 内的灰底和标注是独立图形，生产前须删除。PDF 校对层默认关闭打印，实际输出前请用工厂软件核实背景、标注和 100% 打印尺寸。重新导出同一版本前请另存需要保留的旧生产文件。

## 开发与构建

在 Windows 上使用含 Tk 的 Python 3.13、Node.js 24 和 Inkscape。于仓库根目录运行以下 PowerShell 命令。

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -B -m pytest tests -q -rs
node --test tests/editor.test.mjs tests/ui-state.test.mjs tests/source-size.test.mjs
.\build.bat
```

开发时运行 `.\.venv\Scripts\python.exe -B launcher.py --data-dir .\_qa --port 0`。构建结果在 `dist/LogoMock/`，分发时保留整个目录，排除本机配置、任务和客户素材。
