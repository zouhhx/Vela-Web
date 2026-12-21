# Vela Web（iPhone Safari / PWA）项目文档

> 本目录是 **Vela Web 端的长期知识库**（曾用名 Velora），定位对标 Android 端的 [`../../Velora-Baidu/project-docs/`](../../Velora-Baidu/project-docs/)，面向后续开发者、模型和 Harness。
> 当前阶段：**v0.2.0（M0–M4 全部落地、70 项单测全绿、公网 HTTPS 上线、红队安全/Safari 加固、首屏并行提速及 Vela 品牌与新图标落地；iPhone Safari 真机、PWA 安装观感与实车路测均【未验证】）**；最后核对时间：**2026-12-21**。
> 对标基线：Android 端 **v3.1.1 / versionCode 40（tag `v3.1.1`，commit `91d5912`）**。
> 原则：**代码已写 ≠ 真机已验证；桌面模拟通过 ≠ iPhone Safari 真机与实车路测验收。Web 端功能严格以 Android 现有实际行为为准，不自行发明 Android 没有的功能。**

---

## 1. 项目是什么与立项原因

Vela Web 是 Vela（极简 GPS 限速巡航与零百测速仪表）面向 **iPhone Safari / 主屏幕 PWA** 的独立网页版。

- **立项原因**：iOS 原生开发需要 Apple 开发者账号，成本过高；因此先通过公网 HTTPS 部署的 PWA 方案在 iPhone 上使用。
- **核心前提**：
  - 部署在自有**带 HTTPS 的公网服务器**（域名 + 自动 TLS 证书）；
  - 明确接受 iOS Safari 系统限制（无法后台持续定位、音频与加速度计需用户点击授权触发）；
  - 初期定位为**自用 / 小范围使用**（无需登录口令，像 Android 公开包一样打开即用）；
  - 独立位于 `<工作区>/Velora-Web/`，与 Android 端（`Velora-Baidu/`、`Velora-AMap/`）完全平级隔离，**绝不改动 Android 端代码与工作区根目录 `README.md`**。

---

## 2. 当前版本与事实快照

| 项 | 值 |
|---|---|
| 当前阶段 | **v0.2.0（M0–M4 公网部署、红队加固、首屏并行提速与 Vela 品牌/新图标落地，远端 `github.com/zouhhx/Vela-Web`；iPhone Safari 真机、PWA 安装观感与实车【未验证】）** |
| 对标 Android 基线 | `v3.1.1`（versionCode 40，commit `91d5912`） |
| 目录隔离 | Web 代码与文档全部收敛在 `<工作区>/Velora-Web/`（`docs/`、`deploy/`、`client/`、`server/`、`.gitignore`），与 Android 仓库（`Velora-Baidu/`、`Velora-AMap/`）完全平级隔离 |
| 当前功能范围 | 巡航限速仪表 + 右上角羽化小地图/纯 CSS 展开大地图（高德 JS API 2.0 优先、百度 `BMapGL` 回退 + 「去导航」原生外跳）+ 零百加速（含复用 Android 10 个预制离线 WAV）+ 极简设置/密钥页 + 隐藏 7 连点模拟模式 + PWA 封装；**不含内置网页实时导航与超速提示音** |
| 已落地技术栈 | 前端 `Vite + React 19 + TypeScript + Vitest`（PWA + 高德 JS API 2.0）；后端极薄 `Node.js + TypeScript` 同域代理（静态托管 + 分层缓存 + 百度接口转发 + 高德 `/_AMapService/*` 代理） |
| 百度服务现状（2026-12-10 确认） | 超视距（Horizon WS）试用已过期；红绿灯（Lamp）服务已过期；**HTTP 巡航（`api_cruise/v1/detection|refresh`）权限正常未过期**（已实测 2 次 `status=0` 返回真实 `camera_list`）；服务端已预留 `/ws/horizon` 与 `/api/lamp/*` 代理，前端当前仅启用纯 HTTP 巡航 |
| 视觉真源 | 复用 Android [`../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md`](../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md) 与 6 字重 Inter 离线字体、同心圆角、按需启停 rAF 物理弹簧与 `SevereEdgeGlow` 规范 |

---

## 3. 部署前置与密钥准备

Web 端正式上线前，需由项目持有者自行准备：

1. **一台公网云服务器（VPS）**：基础 1 核 1G Linux（Ubuntu / Debian）即可。
2. **一个公网域名 + HTTPS**：
   - iOS Safari 强制要求 **HTTPS + 域名** 才开放 `Geolocation`、`DeviceMotion`、`Screen Wake Lock` 和主屏幕 PWA 全屏模式（纯 IP + HTTP 会被系统拦截）。
   - 国内服务器需域名已完成 ICP 备案；海外/香港服务器免备案（对 30 秒一次的 HTTP 巡航无明显延迟影响）。
3. **运行环境**：Node.js 20+ 与 **Caddy**（最轻量直接运行方案，自动申请与续期 Let's Encrypt 证书；详见 `deploy/DEPLOY.md`）。
4. **密钥**：
   - **百度服务端 AK**（`BAIDU_SERVER_AK`，即 Android 端的 `horizon.ak`，用于 HTTP 巡航）：存于服务器本地 `server/.env`（不入 Git），并支持在网页设置页本机覆盖；
   - **高德 Web 端 Key 与安全密钥**（`AMAP_JS_KEY` + `AMAP_SECURITY_JS_CODE`，推荐，用于高分屏小地图与展开大地图；安全密钥仅由服务端 `/_AMapService/*` 代理注入，绝不下发浏览器）；未配置高德时可选回退百度浏览器端 AK（`BAIDU_BROWSER_AK`），均不配置则自动降级为几何底纹 `MapBackdrop`；
   - **不需要** MiMo API Key（仅保留零百本地预制离线 WAV 语音，无导航在线 TTS）。

---

## 4. 本目录文档职责与阅读顺序

| 文件 | 职责 |
|---|---|
| `README.md` | 本文：Web 端定位、事实快照、部署前置、文档索引、证据等级 |
| `HANDOFF.md` | 单页交接基线：一句话现状、里程碑清单、核心禁止事项、建议阅读路径 |
| `PRODUCT_REQUIREMENTS.md` | Web 端功能取舍（保留/调整/舍弃）、第一版需求边界、与 Android v3.1.1 对齐清单与当前验收状态 |
| `DECISIONS_AND_BOUNDARIES.md` | 已定产品/技术决策、百度接口实测结论、iOS Safari 硬边界、密钥与目录边界 |
| `ARCHITECTURE.md` | 实际架构（`client/` + `server/`）、Android→Web 纯逻辑映射表、数据流、代理接口与部署拓扑 |
| `IMPLEMENTATION_STATUS.md` | 里程碑拆分（M0–M4）与逐批次实施记录 |
| `BUG_TRACKER.md` | iOS Safari / 百度 / 高德平台硬边界、已知局限与待真机/实车验证清单 |
| `OPEN_QUESTIONS.md` | 未决事项与待实测观察项 |

---

## 5. 证据等级（与 Android 端保持同口径）

- **【设计定稿】**：已在需求与架构文档确认方案，尚未写代码。
- **【代码确认】**：已在 `Velora-Web/` 源码落地，未依赖运行。
- **【单测确认】**：由 `Vitest` 单元测试覆盖。**单测绿 ≠ 真机可用。**
- **【接口实测】**：对真实外部接口发起过受控请求并记录结果（须注明日期、次数与局限）。
- **【真机模拟确认】**：在真实 iPhone Safari / PWA 上经模拟模式验收通过（仅验证 UI/动效/常亮/音频，不代表实车 GPS）。
- **【实车验证】**：真实道路行驶实测通过（当前无车，所有道路与实车项一律标【未验证】）。
- **【未验证】**：尚无对应真机或真实道路证据。
- **【平台硬边界】**：受 iOS Safari 或百度服务授权/接口本身限制，不可按 Bug 处理。
