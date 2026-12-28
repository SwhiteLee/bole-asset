<p align="center">
  <img src="./public/favicon.png" width="96" height="96" alt="BOLE ASSETS 图标">
</p>

<h1 align="center">BOLE ASSETS 素材库</h1>

<p align="center"><strong>让素材更好找，让创意快一步。</strong></p>

<p align="center">
  <a href="https://mkt.bolegames.com/boleassets/">正式版</a> ·
  <a href="https://mkt.bolegames.com/lab/liweifan/boleassets/">内测版</a> ·
  <a href="#本地运行">本地运行</a> ·
  <a href="#构建与内测">构建与内测</a>
</p>

BOLE ASSETS 面向市场和设计团队，方便同事在浏览器里查找、预览和打包下载公司共享盘上的素材。应用只读访问 Share，收藏、购物车和外观设置另行保存，原文件和目录结构保持不变。

线上使用需要登录公司中枢。每位同事能看到的分类和素材库取决于账号权限。

## 使用指南

| 想做什么 | 如何操作 |
| --- | --- |
| 查找素材 | 从顶部导航进入素材库，用左侧文件夹树定位目录。搜索默认覆盖当前目录及其子目录，也可切换到当前素材库或全部可见素材库。选好文件类型后按 `Enter` 或点击放大镜。 |
| 快速预览 | 将鼠标悬停在视频、音频、GIF、序列帧或模型上。浏览器拦截有声播放时，点击素材进入详情。 |
| 查看细节 | 点击素材进入全屏预览，用左右方向键切换。图片与序列帧支持滚轮缩放。点击空白处或按 `Esc` 关闭。 |
| 批量选择 | 打开「批量」，或按住 `Ctrl`（macOS 用 `⌘`）点击或拖框选择。右键对所选素材执行操作，按 `Esc` 退出多选。 |
| 整理与下载 | 用「我的收藏」分组保存常用素材。文件夹可加入购物车，不能收藏。可建立多个购物车，按类型打包下载全部或已选内容。 |
| 打开原目录 | 右键选择「复制地址」。Windows 生成 UNC 路径，macOS 生成 SMB 地址。访问共享盘还需相应的网络和文件权限。 |

### 3D 模型预览

支持 **GLB、glTF 和 FBX**。列表使用静态缩略图，悬停时模型自转并播放第一个可用动画。详情页可拖动鼠标旋转视角，点击或拖动右上角坐标轴调整镜头，也可以选择动画、拖动时间轴和切换循环播放。

- **材质、白模、法线**均可叠加线框。切换到「仅线框」时线框开关锁定，离开后恢复之前的状态。
- **UV** 模式可对照贴图检查展开结果。「包围盒」和「统计」可辅助查看模型尺寸、三角面数和材质信息。
- 外部 `.bin` 和贴图请按模型引用的相对路径放在同一素材库内。若缺少贴图，先核对文件名、大小写和目录层级。

图片、视频、音频、序列帧和文本也可在详情中查看。PSD、PSB、SVG、AI、EPS、PDF 等文件的预览效果取决于文件编码、内嵌预览和可用的解码器。

## 管理素材库

应用发布者和有编辑权限的应用管理员可以从右上角头像菜单进入「设置」。

- 在**素材库与分类**中，从中枢已批准的 Share 选择目录，或输入共享盘地址。可以把子文件夹单独设为素材库，拖拽调整多级分类和导航顺序。
- 在**权限**中设置默认查看名单，也可对分类或素材库单独授权。支持选择通讯录中的部门、同事及手动填写邮箱。只有应用发布者可以修改管理员名单。
- 在**外观**中设置强调色、明暗两版 Logo、导航背景、首页宣传语、字体和推荐内容。个人可从头像菜单选择明亮、黑暗或跟随系统。

若新增共享盘未出现，先检查 [资源声明](./release/app.json) 和中枢审批状态。填写共享盘地址只能帮助应用定位已挂载的目录，无法替代中枢授权。

## 本地运行

前端使用 React、Ant Design、Vite 和 Three.js，后端使用 Python、SQLite 和 FFmpeg。以下步骤适用于 Windows PowerShell，建议使用 Node.js 22.12+ 和 Python 3.13。只运行本地示例无需公司账号或发布钥匙。

### 1. 启动后端

在仓库根目录打开 PowerShell。以下命令在 `.lab/` 中创建独立的开发环境、数据目录和模拟共享盘，并用项目图标作为第一张测试素材。

```powershell
python -m venv .lab/venv
.\.lab\venv\Scripts\python.exe -m pip install -r release/requirements.txt

$env:HUB_TEST_USER = "demo@example.invalid"
$env:ASSET_VIEWERS = $env:HUB_TEST_USER
$env:APP_DATA_DIR = Join-Path $PWD ".lab/demo-data"
$env:HUB_SHARE_MARKET = Join-Path $PWD ".lab/demo-share"
$folder = Join-Path $env:HUB_SHARE_MARKET "Share-Market/市场部/宣传视频/常用素材/01-平面素材"
New-Item -ItemType Directory -Force -Path $folder | Out-Null
Copy-Item -LiteralPath "./public/favicon.png" -Destination (Join-Path $folder "demo.png")

.\.lab\venv\Scripts\python.exe release/app.py
```

后端默认监听 `127.0.0.1:8000`。保留这个终端。上面的模拟账号在默认查看名单中，不具备管理员权限，`HUB_TEST_USER` **仅供本机测试**，线上由中枢提供登录身份。

### 2. 启动前端

在仓库根目录另开一个 PowerShell 窗口。

```powershell
npm ci
npm run dev
```

打开 [本地示例素材库](http://127.0.0.1:5173/#/library/main)，应能看到 `demo.png`。如果 Vite 使用了其他端口，按终端显示的地址打开，再进入「01-平面素材」。可将自己的测试素材放入上面的 `$folder`，刷新页面查看。

## 目录结构

| 路径 | 用途 |
| --- | --- |
| [src/](./src/) | React 页面、搜索、收藏、购物车及素材预览 |
| [public/](./public/) | 标签页图标和静态资源 |
| [release/app.py](./release/app.py) | Python 服务入口，处理素材访问、权限校验与下载 |
| [release/](./release/) | 后端模块、中枢配置、依赖及构建后的页面 |
| [tools/](./tools/) | 内测构建、浏览器回归测试和发布校验 |
| [build-manifest.json](./build-manifest.json) | 仓库所附版本的源码和发布文件校验清单 |

## 构建与内测

在仓库根目录执行。若使用上面的虚拟环境，先将它加入当前 PowerShell 会话的路径，让 npm 脚本使用相同的 Python 依赖。

```powershell
$env:Path = "$PWD\.lab\venv\Scripts;$env:Path"
npm run build
```

构建结果位于 `.lab/current` 指向的目录，包含可编辑源码包 `source.zip`、文件清单 `manifest.json` 和待发布的 `release/`。请在源码目录修改功能，避免直接编辑构建生成的 JS 和 CSS。

**完整回归测试需要额外资源。** 除 Chrome 和 Playwright 外，系统路径中需有 `ffmpeg` 命令。可通过 `CHROME_PATH` 和 `PLAYWRIGHT_PATH` 指定浏览器可执行文件和 Playwright 模块位置。测试还会读取同级项目中的 GLB、FBX 样例，具体文件见 [测试数据准备脚本](./tools/test_lab.py) 和 [浏览器测试脚本](./tools/test_lab.cjs)。这些模型未包含在仓库中。

| 操作 | 命令 | 结果 |
| --- | --- | --- |
| 本地回归 | `npm run test:lab` | 检查模型缩略图与缓存、交互预览、搜索、媒体播放和账号隔离 |
| 发布内测 | `npm run publish:lab` | 校验源码、构建和测试记录后，通过中枢官方脚本的 `--lab` 参数上传 |

仅在确认需要更新内测时执行发布命令。发布钥匙由授权人员配置在本机 `release/.env` 的 `MKT_PUBLISH_KEY` 中，切勿提交到 Git。**直接运行不带 `--lab` 的发布脚本可能更新正式版。** 详细要求见 [发布规矩](./release/发布规矩.md)。

发布后，检查回执地址是否指向内测区，再对照头像菜单中的版本号和 [构建版本文件](./release/version.json)。
