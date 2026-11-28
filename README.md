# 落纸 · TearSheet

[![CI](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/ci.yml?branch=master&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Cloudwhile/TearSheet/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/release.yml?style=flat-square&logo=github&logoColor=white&label=Release)](https://github.com/Cloudwhile/TearSheet/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/Cloudwhile/TearSheet?include_prereleases&style=flat-square&logo=tag&logoColor=white&label=Version)](https://github.com/Cloudwhile/TearSheet/releases)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fcloudwhile%2Ftearsheet-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/Cloudwhile/TearSheet/pkgs/container/tearsheet)
[![License: AGPL v3](https://img.shields.io/github/license/Cloudwhile/TearSheet?style=flat-square&color=blue)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?style=flat-square&logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](./web/package.json)
[![Android](https://img.shields.io/badge/Android-Capacitor_6-3DDC84?style=flat-square&logo=android&logoColor=white)](./android-app)

**落纸（TearSheet）** 是一款隐私优先的手绘纸感活页便签与**限时在线分享协作（Relay）**工具，包含 Android 客户端、网页工作台与 Go 单体轻量服务端。日常便签保存在用户设备本地；当从顶端夹子撕下便签对外分享时，可自由设置**有效时长 / 截止时间**与可选**访问密码**，到达截止时间后服务端自动清空销毁全部图文与协作记录。全局采用开源字体 **霞鹜文楷（LXGW WenKai）** 与手绘纸墨视觉渲染。

---

## 核心特性

- **本地优先与隐私保护**
  - **敏感信息自动遮挡**：自动识别手机号、身份证号、邮箱、学号、微信号、地址、取件码及自定义保护词，贴上黑色隐私胶带；对外分享时自动隐去被遮挡内容。
  - **图片隐私清理与遮挡**：导入照片时自动清除拍摄位置信息，支持自然比例插图展示、手指框选涂抹遮挡、一键删除与撤回恢复。
  - **机密牛皮纸模式**：切换为机密牛皮纸后，客户端与服务端均禁止任何在线上传。
- **AI + 本地协同整理**
  - 支持 **「AI + 本地协同」**、**「仅本地整理」** 与 **「仅 AI 整理」** 三种模式自由切换；未配置外部接口或离线时无缝使用本地整理。
- **限时在线分享、密码保护与自定义印章**
  - **限时自动销毁与可选访问密码**：生成在线分享链接时可设置到期时间与访问密码；到期瞬间自动覆写清零暂存图片与便签数据。
  - **免登录勾选与自定义盖章**：同伴打开链接即可实时勾选待办、补充条目，支持预设木章及**自定义印章文字与任意印泥颜色**，状态实时同步回机主端与 Android 桌面小组件。
- **循环闹铃提醒与桌面小组件**
  - 整张便签与单条待办均可独立设定截止时间；到达提醒时间后闹铃持续循环播放，直到手动点击「停止响铃」或超时自动停下。
  - 支持一键将活页小组件添加到 Android 主屏幕，在桌面直接打勾并双向同步。

---

## 仓库结构

```text
TearSheet/
├── schema/                 # 落纸统一文档 JSON Schema (Draft 2020-12)
├── server/                 # Go 1.24 单体限时中继服务端 (内置静态站点 + API + WebSocket)
├── web/                    # React 19 + TypeScript + Tailwind CSS v4 手绘活页前端
├── android-app/            # Capacitor 6 Android 客户端、离线文字识别插件与桌面小组件
├── deploy/nginx.conf       # 宿主机 Nginx HTTPS / WebSocket 反向代理参考配置片段
├── Dockerfile              # 多阶段跨架构构建镜像 (linux/amd64, linux/arm64)
└── docker-compose.yml      # 单容器零数据库默认编排 (含可选 postgres profile)
```

---

## 快速部署（单容器 + 宿主机 Nginx 反向代理）

`tearsheetd` 单个 Go 进程已同时承载前端静态页面、REST 接口、图片暂存与 WebSocket 同步，**容器内无需再额外运行 Nginx**，直接由服务器宿主机现有的 Nginx / Caddy 反代 `127.0.0.1:8787` 即可。

### 1. 启动 `tearsheet-relay` 容器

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

如需启用可选的 PostgreSQL 存储后端：

```bash
DATABASE_URL="postgres://tearsheet:tearsheet_secret@postgres:5432/tearsheet?sslmode=disable" \
  docker compose --profile postgres up -d
```

### 2. 配置宿主机 Nginx 反代

参考 [`deploy/nginx.conf`](./deploy/nginx.conf) 将域名反向代理至 `http://127.0.0.1:8787`（注意保留 `/api/v1/relay/` 或全局 `Upgrade` / `Connection` 头以支持 WebSocket 实时同步，并设置 `client_max_body_size 16m;` 以支持插图上传）。

### 3. Android 客户端连接自建 Relay 服务

部署完成后，Android 客户端可通过以下任一方式连接并使用你的服务端：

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
