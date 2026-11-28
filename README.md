# 落纸 · TearSheet

[![CI](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/ci.yml?branch=master&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Cloudwhile/TearSheet/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/release.yml?style=flat-square&logo=github&logoColor=white&label=Release)](https://github.com/Cloudwhile/TearSheet/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/Cloudwhile/TearSheet?include_prereleases&style=flat-square&logo=tag&logoColor=white&label=Version)](https://github.com/Cloudwhile/TearSheet/releases)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fcloudwhile%2Ftearsheet-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/Cloudwhile/TearSheet/pkgs/container/tearsheet)
[![License: AGPL v3](https://img.shields.io/github/license/Cloudwhile/TearSheet?style=flat-square&color=blue)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?style=flat-square&logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](./web/package.json)
[![Android](https://img.shields.io/badge/Android-Capacitor_6-3DDC84?style=flat-square&logo=android&logoColor=white)](./android-app)

**落纸（TearSheet）** 是一款端侧隐私优先的手绘纸感活页备忘与**限时图文中继（Relay）**系统，由 Android 客户端、Web 工作台与 Go 轻量中继服组成。日常活页与敏感原文 100% 留存本机；当用户撕下活页对外分享时，客户端按设定时限（快捷时长、跟随活页截止时间或精确指定时间）向中继服上传脱敏后的图片与文字，到达截止时间的瞬间由服务端精确计时器清零销毁全部图文与协作状态。全局采用开源字体 **霞鹜文楷（LXGW WenKai）** 与确定性种子（Seeded SVG）手绘笔迹渲染。

---

## 核心特性

- **端侧零明文防线**
  - **入纸前置拦截**：在本机识别手机号、18 位身份证（`ISO 7064 Mod 11-2` 校验）、邮箱、学号、微信号、地址、取件码及本机自定义敏感词，替换为占位符并贴上手撕黑色隐私胶带。AI 排版仅支持本机离线规则解析或客户端直连自定义 API / 局域网 Ollama，绝不经中继服转发。
  - **图像像素级脱敏**：在端侧通过 Canvas 重编码为无元数据 `WebP` 以物理剥离全部 EXIF 定位参数，并将涂抹黑胶带烧录至像素层。
  - **机密牛皮纸离线保护**：切换为 `confidential_kraft` 纸张后，客户端与中继服同时拒绝一切上传请求。
- **顶端单夹活页与限时图文中继（Relay）**
  - **顶端夹子与撕页动效**：活页纸采用顶端居中夹子固定并从顶端向下撕下，为左右两侧腾出宽敞书写空间；支持导出高清长图或发起限时中继分享。
  - **三步受控中继协议**：客户端先以自定义时限/截止时间向中继服申请会话（`POST /api/v1/relay/sessions`），随后逐张上传像素脱敏 `WebP` 图片（`POST /api/v1/relay/sessions/{id}/assets`）并提交物理脱敏后的文字结构（`PUT /api/v1/relay/sessions/{id}/sheet`）。
  - **到点毫秒级彻底销毁**：中继服默认采用零外部依赖的内存+受控暂存目录运行（同时保留可选 PostgreSQL 存储实现）；到达客户端指定的截止时间后，自动覆写清零图片文件、清空内存/数据库记录，并通过 WebSocket 即时通知所有在线协作者失效。
  - **免登录实时互动**：有效期内协作者打开链接无需注册即可勾选待办、加盖木柄橡胶印章，状态实时回流机主端与 Android 桌面小组件。
- **手绘活页与双粒度提醒**
  - 移动端活页夹采用自然散落叠放布局与两段式抽起动效；支持待办清单（长按拖拽排序、左滑撕除）与无复选框纯手写普通备忘录。
  - 划选任意文字自动弹出悬浮工具栏调整字色、底色、字号、粗斜下划线与红笔圈画；支持整张活页与单条待办独立截止时间及提前 `X` 分钟桌铃提醒。
  - 支持应用内一键将活页小组件固定至 Android 主屏幕，桌面直接勾选并通过 `WorkManager` 可靠同步。

---

## 仓库结构

```text
TearSheet/
├── schema/                 # 落纸统一文档 JSON Schema (Draft 2020-12)
├── server/                 # Go 1.24 轻量限时图文中继服 (默认内存零库，可选 PostgreSQL)
├── web/                    # React 19 + TypeScript + Tailwind CSS v4 手绘活页前端
├── android-app/            # Capacitor 6 Android 客户端、离线 OCR 插件与桌面小组件
├── deploy/                 # Nginx 零日志反向代理与 WebSocket 转发配置
├── Dockerfile              # 多阶段跨架构构建镜像 (linux/amd64, linux/arm64)
└── docker-compose.yml      # 零数据库默认一键编排栈 (含可选 postgres profile)
```

---

## 快速部署（GHCR / Docker Compose）

中继服默认无需安装任何数据库，单二进制或单容器开箱即用。预构建多架构镜像发布于：`ghcr.io/cloudwhile/tearsheet:latest`。

```bash
# 单容器零数据库直接启动中继服与 Web 工作台
docker run -d \
  --name tearsheet-relay \
  -p 8787:8787 \
  ghcr.io/cloudwhile/tearsheet:latest
```

使用 Docker Compose 启动 `tearsheet-relay` + `Nginx`（默认监听 `http://localhost:8080`）：

```bash
docker compose pull
docker compose up -d
```

如需启用可选的 PostgreSQL 存储后端：

```bash
DATABASE_URL="postgres://tearsheet:tearsheet_secret@postgres:5432/tearsheet?sslmode=disable" \
  docker compose --profile postgres up -d
```

---

## 本地开发

### 环境要求

- **Go** `1.24+`
- **Node.js** `22+` 与 **pnpm** `10+`
- **JDK** `21` 与 **Android SDK**（仅构建 Android APK 时需要）
- **PostgreSQL** `15+`（可选，不配置 `DATABASE_URL` 时默认使用内存轻量中继）

### 1. 启动限时中继服

```bash
cd server
go test -v -race ./...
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

浏览器访问 `http://localhost:5173`（`/api`、`/uploads` 与 WebSocket 自动代理至 `127.0.0.1:8787`）。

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
| `DATA_DIR` | 否 | `./data` | 限时中继图片受控暂存目录（到期自动清零覆写并删除） |
| `DATABASE_URL` | 否 | 空（内存轻量中继） | 可选 PostgreSQL 连接串；留空则以纯内存无库模式运行 |
| `STATIC_DIR` | 否 | `../web/dist` | 前端构建产物目录 |
| `PUBLIC_BASE_URL` | 否 | 自动按请求推导 | 生成限时中继短链时使用的外部基准域名 |
| `CORS_ORIGIN` | 否 | `*` | 跨域访问控制响应头（供 Android 原生端中继请求使用） |

---

## 开源许可

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0-only)](./LICENSE) 开源发布。
