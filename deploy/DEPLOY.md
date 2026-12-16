# Velora Web 部署指南（Caddy + Node.js systemd）

> 定位：最轻量单机直接运行方案（1 核 1G Linux VPS 即可），无数据库、无账号体系、无 Docker 依赖。
> 前置要求：iOS Safari 强制 **HTTPS + 公网域名** 才开放定位、加速度计、屏幕常亮与主屏幕 PWA 全屏模式。

---

## 1. 环境准备

- Linux 服务器（推荐 Ubuntu / Debian），放行入站 **TCP 80 / 443** 端口；
- 公网域名已完成 DNS 解析（A/AAAA 记录指向服务器公网 IP；国内服务器需完成 ICP 备案）；
- 安装 **Node.js 20+** 与 **Caddy 2+**；
- 准备百度服务端 AK（`BAIDU_SERVER_AK`，用于 HTTP 巡航）；如需高清小地图/展开大地图预览另备高德 Web 端 Key（`AMAP_JS_KEY`）与安全密钥（`AMAP_SECURITY_JS_CODE`，由服务端 `/_AMapService/*` 代理注入，不暴露前端；也可回退百度浏览器端 AK `BAIDU_BROWSER_AK`；无需 MiMo Key）。

---

## 2. 拉取代码并构建

以独立仓库部署路径 `/opt/velora-web` 为例：

```bash
git clone https://github.com/zouhhx/Velora-Web.git /opt/velora-web

# 构建前端静态产物（输出到 /opt/velora-web/client/dist）
cd /opt/velora-web/client
npm ci
npm run build

# 构建同域代理服务端（输出到 /opt/velora-web/server/dist）
cd /opt/velora-web/server
npm ci
npm run build
```

> 若从旧版合并仓目录（如 `/opt/velora/web`）迁移至 `/opt/velora-web`：
> 1. 克隆并构建 `/opt/velora-web` 后，将旧 `server/.env` **完整复制**到 `/opt/velora-web/server/.env` 并确认 `chmod 600`（切勿覆盖丢失现有密钥）；
> 2. 同步更新 `/etc/systemd/system/velora-web.service` 中的 `WorkingDirectory`、`EnvironmentFile` 与 `ExecStart` 路径，执行 `sudo systemctl daemon-reload && sudo systemctl restart velora-web`；
> 3. Caddy 仍反代 `127.0.0.1:3000`，**保留原有 `/etc/caddy/Caddyfile` 无需改动**；校验公网 `/api/health` 与地图正常后再视需要清理旧目录。

---

## 3. 配置服务端 `.env`（严禁提交到 Git）

```bash
cd /opt/velora-web/server
cp .env.example .env
chmod 600 .env
```

编辑 `/opt/velora-web/server/.env`，填入真实 `BAIDU_SERVER_AK`（其余保持默认仅监听本机回环）：

```dotenv
BAIDU_SERVER_AK=你的百度服务端AK
# 推荐：高德 Web 端 JS API 2.0 Key 与安全密钥（安全密钥由服务端代理注入，不下发浏览器）
AMAP_JS_KEY=
AMAP_SECURITY_JS_CODE=
# 可选回退：百度浏览器端 AK（仅未配置高德时使用）
BAIDU_BROWSER_AK=
# 预留端点开关：超视距 WS 与红绿灯试用未恢复前保持 false（默认关闭，减小公网暴露面）
ENABLE_RESERVED_PROXIES=false
HOST=127.0.0.1
PORT=3000
```

> 注：前端页面「设置 → 数据服务与密钥」仍支持按设备覆盖服务端 AK；清空时自动回退此处 `.env` 中的默认 AK。

---

## 4. 配置并启动 systemd 服务

1. 复制模板并按需修改 `User`、目录路径与 `node` 绝对路径（可用 `which node` 确认）：

```bash
sudo cp /opt/velora-web/deploy/velora-web.service.example /etc/systemd/system/velora-web.service
sudo nano /etc/systemd/system/velora-web.service
```

2. 重载并启动服务：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now velora-web
sudo systemctl status velora-web
```

3. 本机回环健康检查：

```bash
curl -s http://127.0.0.1:3000/api/health
# 预期输出：{"ok":true,"configured":true}
```

---

## 5. 配置 Caddy 自动 HTTPS

1. 复制模板并将 `velora.example.com` 替换为你的域名（若服务器已有其他站点，将站点块追加进现有 `/etc/caddy/Caddyfile` 即可）：

```bash
sudo cp /opt/velora-web/deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile
```

2. 校验并重载 Caddy：

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

3. 公网 HTTPS 验证：

```bash
curl -s https://<你的域名>/api/health
# 预期输出：{"ok":true,"configured":true}
```

---

## 6. 日常更新与排障

### 独立仓日常更新并重启

> 注意：`server/.env` 已被 `.gitignore` 忽略，`/etc/caddy/Caddyfile` 位于系统目录，以下更新命令**不会覆盖**你现有的 `.env` 密钥或 Caddy HTTPS 配置。

```bash
cd /opt/velora-web
git pull --ff-only origin main
cd /opt/velora-web/client && npm ci && npm run build
cd /opt/velora-web/server && npm ci && npm run build
sudo systemctl restart velora-web
sudo systemctl status velora-web --no-pager
curl -s http://127.0.0.1:3000/api/health
```

> 说明：服务端对 `.html`、`sw.js`、`manifest.webmanifest` 下发 `Cache-Control: no-cache`，仅 `/assets/*` 使用 `immutable`，重启后 iPhone Safari / PWA 下次打开即可拉取新版本。

### 常用日志命令

```bash
journalctl -u velora-web -n 50 --no-pager
journalctl -u caddy -n 50 --no-pager
```

---

## 7. 上线后真机验收清单

公网 HTTPS 可访问后，请使用 iPhone Safari 打开站点并「添加到主屏幕」，按 [`../docs/BUG_TRACKER.md`](../docs/BUG_TRACKER.md) 第 2.1 节逐项完成真机模拟验收（`WEB-V01`~`WEB-V06`）。实车道路项（`WEB-R01`~`WEB-R05`）在未实车路测前一律维持【未验证】。
