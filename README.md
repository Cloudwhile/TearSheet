# 落纸 · TearSheet

[![CI](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/ci.yml?branch=master&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Cloudwhile/TearSheet/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/actions/workflow/status/Cloudwhile/TearSheet/release.yml?style=flat-square&logo=github&logoColor=white&label=Release)](https://github.com/Cloudwhile/TearSheet/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/Cloudwhile/TearSheet?include_prereleases&style=flat-square&logo=tag&logoColor=white&label=Version)](https://github.com/Cloudwhile/TearSheet/releases)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fcloudwhile%2Ftearsheet-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/Cloudwhile/TearSheet/pkgs/container/tearsheet)
[![License: AGPL v3](https://img.shields.io/github/license/Cloudwhile/TearSheet?style=flat-square&color=blue)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?style=flat-square&logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](./web/package.json)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?style=flat-square&logo=postgresql&logoColor=white)](./docker-compose.yml)
[![Android](https://img.shields.io/badge/Android-Capacitor_6-3DDC84?style=flat-square&logo=android&logoColor=white)](./android-app)

**落纸（TearSheet）** 是一款端侧隐私优先的手绘纸感活页备忘与免登录实时协作系统，由 Android 客户端、Web 工作台与 Go + PostgreSQL 实时同步服务端组成。全局采用开源字体 **霞鹜文楷（LXGW WenKai）** 与确定性随机种子（Seeded SVG）手绘笔迹渲染，支持杂乱通知端侧脱敏排版、左脊撕页导出高清长图、免登录多端实时勾选盖章以及截止时间桌铃提醒。

---

## 核心特性

- **端侧四层零明文防线**
  - **入纸前置拦截**：在设备本地识别手机号、18 位身份证（`ISO 7064 Mod 11-2` 校验）、邮箱、学号、微信号、地址、取件码及本机自定义敏感词，替换为 `[PHONE_1]` 等占位符后再交由模型结构化排版，回包后仅在本机内存还原并贴上手撕黑色隐私胶带。
  - **图像像素级脱敏**：在端侧通过 Canvas 重编码为无元数据 `WebP` 以物理剥离全部 EXIF 定位参数，并支持手绘涂抹黑胶带烧录至像素层。
  - **分享前物理剔除**：生成协作短链上传 PostgreSQL 前删除所有敏感字段原文与占位符映射，服务端二次校验拒绝任何残留明文写入。
  - **机密牛皮纸硬阻断**：切换为 `confidential_kraft` 纸张后，前端网络守卫与服务端校验同时阻断一切云端请求。
- **手绘活页与自由批注体验**
  - 活页夹采用打孔纸页自然散落叠放布局，支持两段式抽起预览与展开。
  - 同时支持**待办清单活页**（长按拖拽任意排序、左滑移除、印章批注）与**纯手写普通备忘录**（无复选框段落随笔）。
  - 划选任意文字自动弹出悬浮样式工具条，支持加粗、斜体、下划线、删除线、字号、任意字色/荧光底色、红笔圈重点与手贴隐私黑胶带。
- **左脊撕页分享与免登录协作**
  - 从活页本左侧装订脊撕下纸页（带撕裂孔眼边缘），可导出 `3x DPR` Canvas 2D 高清长图，或生成 `24h / 7d` 自动到期销毁的免登录协作短链。
  - 协作者打开链接无需注册即可勾选待办、加盖互动印章，状态通过 WebSocket 实时回流机主端。
- **双粒度截止时间与桌铃提醒**
  - 支持为整张活页或单条待办独立设定截止时间，在到期前用户设定的 `X` 分钟自动触发清脆桌铃与系统通知。
- **Android 原生增强**
  - 系统级 `ACTION_SEND` 文本/图片分享直达入纸、离线中文文本识别（ML Kit）、桌面小组件（`AppWidgetProvider` + `WorkManager` 可靠后台同步）。

---

## 仓库结构

```text
TearSheet/
├── schema/                 # 落纸统一文档 JSON Schema (Draft 2020-12)
├── server/                 # Go 1.24 + PostgreSQL 零日志受控代理与 WebSocket 协作后端
├── web/                    # React 19 + TypeScript + Tailwind CSS v4 手绘活页前端
├── android-app/            # Capacitor 6 Android 客户端、离线 OCR 插件与桌面小组件
├── deploy/                 # Nginx 反向代理、零日志分区与安全响应头配置
├── Dockerfile              # 多阶段跨架构构建镜像 (linux/amd64, linux/arm64)
└── docker-compose.yml      # PostgreSQL 17 + TearSheet Server + Nginx 一键编排栈
```

---

## 快速部署（GHCR / Docker Compose）

仓库预构建多架构镜像发布于 GitHub Container Registry：`ghcr.io/cloudwhile/tearsheet:latest`。

```bash
# 拉取预构建镜像并启动完整服务栈（PostgreSQL 17 + Server + Nginx）
docker compose pull
docker compose up -d
```

默认监听 `http://localhost:8080`。如需从本地源码重新构建镜像：

```bash
docker compose up -d --build
```

单独运行容器（连接已有 PostgreSQL 实例）：

```bash
docker run -d \
  --name tearsheet \
  -p 8787:8787 \
  -e DATABASE_URL="postgres://tearsheet:password@postgres-host:5432/tearsheet?sslmode=disable" \
  ghcr.io/cloudwhile/tearsheet:latest
```

---

## 本地开发

### 环境要求

- **Go** `1.24+`
- **Node.js** `22+` 与 **pnpm** `10+`
- **PostgreSQL** `15+`
- **JDK** `21` 与 **Android SDK**（仅构建 Android APK 时需要）

### 1. 启动后端服务

复制 `server/.env.example` 为 `server/.env` 并配置 `DATABASE_URL`：

```bash
cd server
cp .env.example .env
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

浏览器访问 `http://localhost:5173`（`/api` 与 WebSocket 请求自动代理至 `127.0.0.1:8787`）。

### 3. 构建 Android 客户端

```bash
# 先在 web/ 目录完成前端构建
cd web && pnpm run build:fonts && pnpm run build

# 同步前端静态资源至 Android 工程并编译 APK
cd ../android-app
pnpm install
npx cap sync android
cd android
./gradlew assembleDebug
```

如需本地构建正式签名的 Release APK，传入签名环境变量后执行 `assembleRelease`：

```bash
export ANDROID_KEYSTORE_PATH="/path/to/release.jks"
export ANDROID_KEYSTORE_PASSWORD="your_keystore_password"
export ANDROID_KEY_ALIAS="tearsheet"
export ANDROID_KEY_PASSWORD="your_key_password"

./gradlew assembleRelease --no-daemon
```

GitHub Actions `Release` 工作流已集成仓库级签名密钥（`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`），推送 `v*` 版本标签时将自动推送多架构镜像至 GHCR，并签发附带 `SHA256SUMS.txt` 的多平台服务端归档包与已签名 Android Release APK。

---

## 环境变量说明

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `DATABASE_URL` | 是 | — | PostgreSQL 连接串（启动时自动执行幂等表结构迁移） |
| `PORT_ADDR` | 否 | `:8787` | HTTP 与 WebSocket 监听地址 |
| `DATA_DIR` | 否 | `./data` | 脱敏插图静态存储根目录 |
| `STATIC_DIR` | 否 | `../web/dist` | 前端构建产物目录 |
| `PUBLIC_BASE_URL` | 否 | 自动按请求推导 | 生成协作短链时使用的外部基准域名 |
| `LLM_BASE_URL` | 否 | `https://api.openai.com/v1` | 服务端受控模型接口地址（客户端不可覆盖，消除 SSRF） |
| `LLM_API_KEY` | 否 | 空（自动回退本地规则引擎） | 服务端受控模型密钥 |
| `LLM_MODEL` | 否 | `gpt-4o-mini` | 服务端默认结构化模型名称 |

---

## 开源许可

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0-only)](./LICENSE) 开源发布。
