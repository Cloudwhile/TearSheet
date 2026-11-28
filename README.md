# 落纸 · TearSheet

[![CI](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/ci.yml?branch=master&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Cloudwhile/TearSheet/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/release.yml?style=flat-square&logo=github&logoColor=white&label=Release)](https://github.com/Cloudwhile/TearSheet/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/Cloudwhile/TearSheet?include_prereleases&style=flat-square&logo=tag&logoColor=white&label=Version)](https://github.com/Cloudwhile/TearSheet/releases)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fcloudwhile%2Ftearsheet-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/Cloudwhile/TearSheet/pkgs/container/tearsheet)
[![License: AGPL v3](https://img.shields.io/github/license/Cloudwhile/TearSheet?style=flat-square&color=blue)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?style=flat-square&logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](./web/package.json)
[![Android](https://img.shields.io/badge/Android-Capacitor_6-3DDC84?style=flat-square&logo=android&logoColor=white)](./android-app)

**落纸（TearSheet）** 是一款本地隐私优先的手绘纸感活页便签与**限时在线分享协作（Relay）**工具，由 **Android 原生客户端**（个人日常主力端，纯单机离线即可完整使用）与 **可选自建的 Go 轻量限时分享服务端**（含内置轻量 Web 在线分享与协作页）两部分组成。日常便签保存在用户设备本机；当从顶端金属夹撕下便签对外在线分享时，可自由设置**有效时长 / 截止时间**与可选**访问密码**，到达截止时间后服务端自动覆写清零并物理销毁全部图文与协作记录。全局采用开源字体 **霞鹜文楷（LXGW WenKai）** 与手绘纸墨视觉渲染。

---

## 客户端与服务端说明（定位、边界与关系澄清）

为避免安装与部署时混淆，请先了解 **客户端** 与 **服务端（含内置 Web 网页端）** 的职责边界：

| 维度 | Android 客户端（`.apk` 安装包） | 限时分享服务端（`tearsheetd` / Docker 镜像） | 服务端内置 Web 网页端（浏览器打开域名） |
| :--- | :--- | :--- | :--- |
| **核心定位** | **个人日常主力活页夹 App** | **可选自建的限时在线分享与多人协作中继服** | **轻量在线分享链接发布与免登录扫码协作页** |
| **是否必装 / 必部署** | **日常记事必装**（安装 APK 即可直接使用） | **按需可选部署**（仅需「在线链接/二维码分享」时使用，单机用户无需部署） | 随服务端自动内置，同伴扫码或点开链接直接在浏览器打开，无需安装任何应用 |
| **离线与联网关系** | **完全支持纯单机离线独立运行**；仅在生成或参与在线分享链接时连接服务端 | 需部署在可访问的服务器或局域网主机，负责 HTTP / WebSocket 实时中转 | 依赖所访问的服务端运行，仅用于在线分享与实时互动 |
| **包含的核心能力** | 多页活页夹管理、清单/备忘录混排、拖拽排序、**自定义桌面与纸面背景色/壁纸**、JSON 本地备份恢复、**机密牛皮纸纯本机模式**、敏感信息黑胶带遮挡、**离线中文图片文字识别（OCR）**、AI + 本地混合入纸、**到期循环闹铃与通知栏控制**、**桌面交互小组件（兼容小米澎湃 HyperOS 权限引导）**、**导出高清长图保存系统相册**、应用内检查更新 | 暂存脱敏后的单张分享便签、纸面背景与插图、校验可选访问密码、实时广播多人打勾与文字/图片盖章、支持机主凭令牌原地更新已发二维码内容、**到期瞬间自动覆写销毁全部数据** | 快速撰写单张分享便签生成二维码/链接、自定义网页端桌面与纸面背景、在当前浏览器本地暂存草稿与本人有效链接、免登录参与多人实时打勾、补充条目、加盖文字章/图片章、点击查看印章大图及撤回本人印章 |
| **不包含的能力（边界）** | 不强制绑定任何官方云端账号 | **不是云同步网盘**：无账号体系、不备份个人多页活页夹、不接收机密牛皮纸便签、不经手黑胶带敏感原文与用户 AI 密钥 | **不是完整个人客户端**：不包含多页活页夹归档、机密牛皮纸、离线 OCR、系统循环闹铃或手机桌面小组件 |

> [!IMPORTANT]
> - **普通个人用户**：如果只需要在手机上记待办、写备忘录、设截止闹铃、挂桌面小组件或导出手绘长图发给朋友，**直接下载安装 Android 客户端 `.apk` 即可，完全不需要下载或部署服务端**。
> - **需要多人在线勾选 / 盖章协作的用户**：可自建部署一个轻量服务端（单进程零数据库即可运行），并在 Android 客户端「设置 → 在线分享服务」中填入你的服务域名；同伴无需安装客户端，直接用微信或系统浏览器扫码即可实时打勾与盖章。

---

## 核心特性

- **本地优先、隐私脱敏与防误删保护**
  - **敏感信息自动遮挡**：端侧自动识别手机号、18 位身份证号（含校验位核验）、邮箱、学号、微信号、地址、取件码及自定义保护词，贴上黑色隐私胶带；对外在线分享时在客户端侧物理剥离被遮挡原文。
  - **图片隐私清理与遮挡**：导入照片时自动清除 EXIF 拍摄定位信息，支持自然比例插图展示、手指框选涂抹打码、撤回恢复；删除待办、段落、插图、整页活页与清空草稿均配备手绘纸感二次确认防误触。
  - **机密牛皮纸模式**：切换为机密牛皮纸后，客户端与服务端双重硬性阻断任何在线上传与外发。
- **AI + 本地协同入纸整理（客户端直连）**
  - 支持 **「AI + 本地协同」**、**「仅本地整理」** 与 **「仅 AI 整理」** 三种模式自由切换；AI 接口由客户端直连用户自配端点（不经服务端中转），未配置接口或离线时无缝使用本地解析器，并支持一键安全清空输入草稿。
- **限时在线分享、二维码智能同步与文字/图片印章**
  - **限时自动销毁与可选访问密码**：撕下生成在线分享链接时可设定到期时间与访问密码；到期瞬间服务端自动覆写清零暂存图片与便签记录。
  - **重写内容智能分流与原地同步**：修改或重写便签内容后再次分享时，自动识别变更并引导生成全新二维码，同时支持机主一键「同步更新到原二维码」实时刷新旧码内容。
  - **免登录勾选、图片盖章与印章撤回**：同伴打开链接即可实时勾选待办、补充条目，支持预设木章、**自定义文字色章**与**自定义图片印章（选图入章 + 短注 + 任意印泥颜色）**，支持本人或便签创建者撤回印章，状态实时同步回机主客户端与 Android 桌面小组件。
  - **高清手绘长图直存相册**：支持将整张便签（含可选分享二维码角标与印章笔迹）渲染为高清长图并直接保存至手机系统相册（`Pictures/TearSheet`）。
- **循环闹铃提醒与桌面交互小组件（Android 客户端专属）**
  - 整张便签与单条待办均可独立设定截止时间；到达提醒时间后触发高优先级系统通知并循环响铃，支持通知栏一键「停止响铃」。
  - 支持在应用内一键向系统桌面请求添加活页小组件（含实时待办预览），在手机主屏幕直接打勾并双向同步。

---

## 仓库结构

```text
TearSheet/
├── schema/                 # 落纸统一文档 JSON Schema (Draft 2020-12)
├── server/                 # 【服务端】Go 1.24 单体限时分享中继服 (API + WebSocket + 静态托管)
├── web/                    # 【共享前端】React 19 + TypeScript 手绘界面 (按运行环境呈现完整客户端视图或轻量 Web 分享协作页)
├── android-app/            # 【客户端】Capacitor 6 Android 原生壳工程、离线中文 OCR、相册保存、闹铃与桌面小组件
├── scripts/                # 版本发布说明提取与构建辅助脚本
├── deploy/nginx.conf       # 宿主机 Nginx HTTPS / WebSocket 反向代理参考配置片段
├── Dockerfile              # 服务端多阶段跨架构构建镜像 (linux/amd64, linux/arm64)
└── docker-compose.yml      # 服务端单容器零数据库默认编排 (含可选 postgres profile)
```

---

## 客户端安装与服务端部署

### 一、Android 客户端安装与升级（个人日常使用，无需服务端）

1. 前往 [GitHub Releases](https://github.com/Cloudwhile/TearSheet/releases) 页面，下载最新版本的 **`TearSheet-v*-android-release.apk`** 安装到 Android 8.0+ 手机即可离线独立使用全部个人活页夹、闹铃、桌面小组件与长图导出功能。
2. 已安装 `v0.1.0-alpha.3` 及以上版本的客户端支持启动自动检测仓库新版本、在应用底部显示非阻挡下载进度条后台下载新版 APK、自动调起系统覆盖安装（保留全部本地便签数据），并在升级完成后自动清理安装包缓存。

### 二、服务端快速部署（可选自建，仅「在线链接 / 二维码协作」需要）

`tearsheetd` 单个 Go 进程已同时承载内置轻量 Web 分享协作静态页、REST 接口、图片暂存与 WebSocket 同步，**容器内无需再额外运行 Nginx**，直接由服务器宿主机现有的 Nginx / Caddy 反代 `127.0.0.1:8787` 即可（也可从 Releases 下载对应系统的 `tearsheet-v*-{linux,darwin,windows}` 独立压缩包直接运行）。

#### 1. 启动 `tearsheet-relay` 容器

```bash
# 方式 A：docker run 单容器启动（默认仅绑定本机 127.0.0.1:8787 供宿主机 Nginx 反代）
docker run -d \
  --name tearsheet-relay \
  --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -e PUBLIC_BASE_URL="https://note.example.com" \
  ghcr.io/cloudwhile/tearsheet:latest

# 方式 B：Docker Compose 启动
PUBLIC_BASE_URL="https://note.example.com" docker compose up -d
```

如需启用可选的 PostgreSQL 存储后端（默认留空即为零外部依赖纯内存模式）：

```bash
DATABASE_URL="postgres://tearsheet:tearsheet_secret@postgres:5432/tearsheet?sslmode=disable" \
  docker compose --profile postgres up -d
```

#### 2. 配置宿主机 Nginx 反代

参考 [`deploy/nginx.conf`](./deploy/nginx.conf) 将域名反向代理至 `http://127.0.0.1:8787`（注意保留 `/api/v1/relay/` 或全局 `Upgrade` / `Connection` 头以支持 WebSocket 实时同步，并设置 `client_max_body_size 16m;` 以支持插图上传）。

### 三、Android 客户端连接自建服务端

自建服务端部署完成后，Android 客户端可通过以下任一方式连接并使用该服务进行撕下在线分享：

1. **在设置页配置（推荐）**：打开 Android 客户端 → **「设置」→「在线分享服务」** → 输入你的域名（如 `https://note.example.com`）→ 点击 **「测试连接并保存」**。此后撕下分享与桌面小组件同步均会自动使用该服务器。
2. **在撕下分享弹窗填写**：在任意便签点击「撕下分享」，直接在分享服务器地址栏输入域名，生成链接时会自动保存。
3. **粘贴分享链接自动识别**：在「设置 → 在线分享服务」中粘贴任意该服务器生成的分享链接（或从其他应用将该链接分享给「落纸」），客户端会自动识别并保存该链接所属的服务器地址，同时在应用内直接打开协作页。
4. **自行编译专属 APK 时固化默认地址**：构建前端时传入环境变量 `VITE_DEFAULT_SERVER_ORIGIN=https://note.example.com pnpm run build`，安装后无需手动填写即默认指向你的服务器。

---

## 本地开发

### 1. 启动服务端

```bash
cd server
go test -v ./...
go run ./cmd/tearsheetd
```

### 2. 启动前端工作台

```bash
cd web
pnpm install
pnpm run build:fonts
pnpm test --run
pnpm dev
```

浏览器访问 `http://localhost:5173`。

### 3. 构建 Android 客户端

```bash
cd web && pnpm run build:fonts && pnpm run build
cd ../android-app
pnpm install
npx cap sync android
cd android
./gradlew assembleDebug
```

---

## 环境变量说明

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `PORT_ADDR` | 否 | `:8787` | HTTP 与 WebSocket 监听地址 |
| `RELAY_BIND` | 否 | `127.0.0.1:8787` | `docker-compose.yml` 宿主机监听地址 |
| `DATA_DIR` | 否 | `./data` | 限时分享图片暂存目录（到期自动覆写清零并删除） |
| `DATABASE_URL` | 否 | 空（内存模式） | 可选 PostgreSQL 连接串；留空则以纯内存零外部依赖运行 |
| `STATIC_DIR` | 否 | `../web/dist` | 前端构建产物目录 |
| `PUBLIC_BASE_URL` | 否 | 自动按请求推导 | 生成分享链接时使用的外部公开域名（如 `https://note.example.com`） |
| `CORS_ORIGIN` | 否 | `*` | 跨域访问控制响应头（供 Android 客户端直连使用） |

---

## 开源许可

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0-only)](./LICENSE) 开源发布。
