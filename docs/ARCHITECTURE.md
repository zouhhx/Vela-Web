# ARCHITECTURE.md — Vela Web 技术架构

> 状态：**【v0.3.3 / Vela CE-025 浏览态相机跟随红队补丁加固基线，与源码同步】**（2027-01-03）。
> **注意**：本文已随 M1–M4 及 `9de1dbf` 加固源码与部署模板同步校对，冲突时仍以 `Velora-Web/` 源码为准。
> 对标 Android 架构见 [`../../Velora-Baidu/project-docs/ARCHITECTURE.md`](../../Velora-Baidu/project-docs/ARCHITECTURE.md)；设计 Token 真源见 [`../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md`](../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md)。

---

## 1. 总体拓扑（同域单进程 + PWA）

```text
iPhone Safari / 主屏幕 PWA (HTTPS 域名)
  │
  ▼ (443 HTTPS + WSS, Caddy 自动 TLS 反代)
server/ (Node.js 20+ / TypeScript, 监听 127.0.0.1:3000)
  ├─ 静态文件托管 (client/dist: HTML/JS/CSS/manifest/SW/离线 WAV)
  ├─ GET  /api/cruise/detection  ──► https://api.map.baidu.com/api_cruise/v1/detection（参数校验 + 同源检查 + 按 IP 限流）
  ├─ GET  /api/cruise/refresh    ──► https://api.map.baidu.com/api_cruise/v1/refresh（参数校验 + 同源检查 + 按 IP 限流）
  ├─ POST /api/lamp/static       ──► 百度 static_lamp_search（预留，默认 ENABLE_RESERVED_PROXIES=false 返回 503）
  ├─ GET  /api/lamp/dynamic      ──► 百度 dynamic_lamp_search（预留，默认 ENABLE_RESERVED_PROXIES=false 返回 503）
  ├─ WS   /ws/horizon            ──► wss://api.map.baidu.com/websocket（预留，默认关闭；开启后限连接数与 16 KB 帧上限）
  ├─ GET  /_AMapService/*        ──► 高德白名单路径（/v4/map/、/v3/vectormap、/v3/config/、/v3/traffic/；防 SSRF + 服务端注入 jscode + 按 IP 限流）
  ├─ GET  /api/config            ──► 下发浏览器端公开 Key（高德 JS Key / 可选百度浏览器端 AK；no-store，绝不含服务端 AK 或 jscode）
  └─ GET  /api/health            ──► 进程存活与是否已配置默认服务端 AK（脱敏布尔值）
```

**设计原则**：
- 浏览器只访问同一 HTTPS 域名，彻底消灭 CORS 问题；
- 服务端默认从 `.env` 读取 `BAIDU_SERVER_AK`；若前端请求头携带用户自定义 `X-Velora-Server-Ak`（来自设置页本机覆盖），优先使用该值，清空则回退服务器默认 AK；
- 静态缓存策略：`.html`、`sw.js`、`manifest.webmanifest` 统一 `no-cache`；仅 Vite 内容哈希产物 `/assets/*` 启用 `public, max-age=31536000, immutable`；其余静态资源（`/fonts/*`、`/audio/*`、`/icons/*`）为 `public, max-age=86400`；
- 不持久化用户轨迹、不建数据库、不设账号体系，服务端完全无状态，单进程 1C1G VPS 即可长期运行。

---

## 2. 实际目录结构（独立目录 `Velora-Web/`）

```text
Velora-Web/
├── .github/workflows/deploy.yml # GitHub Actions 自动校验（typecheck/test/build）与受限 SSH 自动部署（仅 client/server 改动触发）
├── .gitignore                   # 独立忽略 node_modules / dist / .env / .env.* / coverage / *.tsbuildinfo / 日志与系统杂项
├── docs/                        # 本长期知识库（已同步至 v0.3.3 基线）
├── deploy/                      # Caddy + Node.js systemd 轻量部署模板（Caddyfile.example / velora-web.service.example / DEPLOY.md，不含 Docker Compose）
├── client/                      # 前端 PWA（Vite + React 19 + TypeScript + Vitest）
│   ├── public/
│   │   ├── manifest.webmanifest # PWA 全屏配置（display: standalone，no-cache）
│   │   ├── sw.js                # 离线 Service Worker（预缓存前端壳、6 字重 Inter 与 10 个 WAV，直通 /api/*、/ws/*、/_AMapService，no-cache）
│   │   ├── fonts/               # 复用 Android 6 字重 Inter 数字子集（inter_*.ttf）
│   │   ├── icons/               # apple-touch-icon.png / icon-192.png / icon-512.png / icon.svg
│   │   └── audio/               # 复用 Android 10 个零百预制 WAV（accel_*.wav）
│   └── src/
│       ├── domain/              # 1:1 移植 Android 纯逻辑（零浏览器依赖，Vitest 全覆盖）
│       │   ├── models.ts / coordUtil.ts / locationQuality.ts / speedFilter.ts / distanceFormat.ts
│       │   ├── serviceFailurePolicy.ts / overspeedDetector.ts / intervalEngine.ts / intervalTracker.ts
│       │   ├── passedCameraTracker.ts / cruiseLaneTracker.ts / trafficLightResolver.ts / roadDataMerger.ts
│       │   ├── cruiseRequestPolicy.ts / cruiseUiState.ts / baiduMappers.ts
│       │   └── accel/           # models / performanceCalculator / zeroHundredSession / accelSpeedFilter / accelMilestoneTracker / accelHistoryFormatter / accelAssistPolicy / accelGnssAdapter
│       ├── services/            # 浏览器/网络适配层
│       │   ├── geolocation.ts   # watchPosition + 2.5s hold + 双时钟新鲜度 + 失锁清样 + visibilitychange 恢复
│       │   ├── wakeLock.ts      # Screen Wake Lock 前台自动申请与续锁
│       │   ├── cruiseProvider.ts# 同域 /api/cruise/* HTTP 巡航（12s 超时 + tick 去重 + 重置复位 IDLE；WS/Lamp 暂未启用）
│       │   ├── accelVoice.ts    # Web Audio 离线 WAV 预解码 + App 根部手势/静音帧预解锁（默认冰糖）
│       │   ├── accelSensor.ts   # DeviceMotionEvent（仅点击开关时申请 iOS 权限）
│       │   ├── accelStore.ts    # localStorage 零百历史记录持久化
│       │   ├── externalNav.ts   # 「去导航」跨平台外跳（iOS Apple/高德/百度；Android geo:/高德/百度）
│       │   └── settingsStore.ts # localStorage 设置与可选 AK 覆盖持久化
│       ├── demo/                # 隐藏 7 连点模拟剧本（cruiseDemoScenario / accelDemoTimelines）
│       └── ui/                  # 复刻 Android 设计系统（含 GPU 切页堆栈、纯 GPU SevereEdgeGlow、BrowseCarMarkerSmoother/BrowseMapCameraFollower 同帧锁中、AMapView / BaiduMapView / MapBackdrop / MapTransitionLayer 逐级回退）
└── server/                      # 极薄 Node.js + TypeScript 同域托管与代理
    ├── .env.example             # 仅模板（BAIDU_SERVER_AK / AMAP_JS_KEY / AMAP_SECURITY_JS_CODE / BAIDU_BROWSER_AK / ENABLE_RESERVED_PROXIES / HOST / PORT），真实 .env gitignored
    ├── src/
    │   ├── server.ts            # 静态托管（分层缓存 + 路径穿越 403）+ 防 SSRF 高德代理 + 百度代理 + 限流/同源/参数校验 + 预留端点开关 + 脱敏健康检查
    │   └── index.ts             # 单进程启动入口
    └── test/server.test.ts      # 14 项代理、SSRF/白名单、参数/跨站校验、限流、预留端点开关、缓存头与安全单测
```

---

## 3. Android → Web 核心纯逻辑 1:1 映射表

| Android 源码（v3.1.1） | Web 模块 (`client/src/domain/`) | 关键一致点 |
|---|---|---|
| `OverspeedDetector.kt` | `overspeedDetector.ts` | 无限速 `UNKNOWN`、无电子眼 `NORMAL`、区间内仅 `OVER`、单点 `OVER/SEVERE` |
| `CruiseViewModel.kt` (`buildCruiseUiState` / `isCruiseSevereAlertActive`) | `cruiseUiState.ts` | 道路限速仅展示、警示唯一依据电子眼/区间自身限速、800m 范围、三档限速独立 |
| `IntervalEngine.kt` + `IntervalTracker.kt` | `intervalEngine.ts` + `intervalTracker.ts` | `MIN_SPEED_COVERAGE = 0.70`、60s 冷却、30s 刷新跨越保留累计 |
| `PassedCameraTracker.kt` | `passedCameraTracker.ts` | 保守双通道过点淘汰、不淘汰 `rawType 5/9`、`<1.5 m/s` 永不淘汰 |
| `CruiseLaneTracker.kt`（v3.2.10） | `cruiseLaneTracker.ts` | 缓存沿途多路口 `lane_info`、无 500m 门控提前展示、150s 陈旧过期、1Hz 过线/偏航（含 `cachedRoadBearingDeg` 回退）消除、`<1.5 m/s` 防误消、90s 同直路抗闪断 |
| `MergedBaiduProvider.kt` (`RoadDataMerger`) | `roadDataMerger.ts` | 失效源不贡献字段、超视距过期无缝降级纯 HTTP |
| `CruiseRequestPolicy.kt`（v3.2.10） | `cruiseRequestPolicy.ts` | 首次立即、常规 60s（`detectionStaleMs = 120s`）、高速 `30s+800m`、转弯 `15s+80m+50°`、静止无数据 90s / 有数据 `<25m` 节流、`302` 退避 15min、`resetSession()` |
| `BaiduMappers.kt` + `Enums.kt`（v3.2.6） | `baiduMappers.ts` | `ext_info=20`、码值 `53` 排除、`speedLimit = null` 不拿摄像头限速填充、顺向候选路由校验与 `steps[].guidance.visual_instructions[].lane_info[]` 全段解析 |
| `TrafficLightResolver.kt` | `trafficLightResolver.ts` | 严格以百度返回 `timestamp` 推进多方向/多相位倒计时 |
| `ZeroHundredSession.java` + `PerformanceCalculator.java` | `accel/zeroHundredSession.ts` + `performanceCalculator.ts` | 静止 2s、0.5 km/h 插值、纯 GNSS `t0`、`12 km/h` 终点容差、`25 m/s²` 防跳变、`<40 km/h` 静默重置 |
| `AccelMilestoneTracker.kt` | `accel/accelMilestoneTracker.ts` | 严格依据原生 GNSS 速度触发 60 / 100 离线语音 |

---

## 4. 关键运行时数据流

### 4.1 巡航态主链路
1. `geolocation.ts` 启动 `watchPosition({ enableHighAccuracy: true, maximumAge: 0 })`，将浏览器 `GeolocationPosition` 转为 `GpsSample`（WGS-84）并经 `locationQuality.ts` 判定 `NONE / APPROXIMATE / GOOD`（保留 2.5s 防闪断 hold）。
2. `cruiseProvider.ts` 接收 `GOOD` 样本：
   - 驱动 HTTP 巡航（`CruiseRequestPolicy` 含转弯提前刷新门控、`point_list` 上限 12 点 + 转弯裁旧点 → `GET /api/cruise/detection|refresh`），每次新 GPS 样本即时按 `haversine` 重算距离、跑 `PassedCameraTracker`、`IntervalTracker` 与 `CruiseLaneTracker`（即使 `camera_list` 为空也 1Hz 推进车道）；
   - **当前通道现状**：服务端已预留 `/ws/horizon`、`/api/lamp/static`、`/api/lamp/dynamic` 代理，领域层也已完成 `parseHorizonEvent` / `HorizonLocStamp` / `parseLampDynamicResponse` / `RoadDataMerger` / `TrafficLightResolver` 移植与单测；因当前账号超视距与红绿灯试用均已过期，前端 `WebCruiseProvider` 当前仅启用 HTTP 巡航（免费下发电子眼与沿途路口车道，不空跑无效重连），设置页「服务状态」如实标注为「预留（未启用）」，待更换有效 AK 后再补前端连接层并开启 `ENABLE_RESERVED_PROXIES=true` 实测。
3. `buildCruiseUiState`（以及未来多源时的 `RoadDataMerger.merge(horizon, http)`）产出状态驱动 UI：
   - `SpeedGauge`（160 km/h 满表，Canvas + **按需启停 `requestAnimationFrame`** 物理阻尼弹簧，收敛静止或大地图展开稳态/子页覆盖隐藏时 0 CPU/GPU）；
   - `LimitSign`（沿弧动态定位，纯 HTTP 时为 `null` 自动隐藏，按需 rAF + 隐藏态停帧）；
   - `LaneGuide` / `CameraCapsule` / `IntervalAvgCircle` / `TrafficLightCapsule`（按 CE-013 底部三档贴底自适应，`LaneGuide` 为等权白底黑箭头独立卡片并遵循 CE-004 `FORK_BOTH` `1.28:1` 宽画布；其余组件按需 rAF 并在隐藏态停 rAF 与 250ms ticker/黄闪动画且不清空行，切回即刷新）；
   - `SevereEdgeGlow`（全屏 `pointer-events: none` 四边静态渐变红光 + inset 细边框，纯 GPU `opacity` 呼吸动画，非严重超速时完全静止 0 CPU/GPU）。

### 4.2 零百加速链路（可完全离线）
1. 进入零百视图自动待命，复用全局 `geolocation.ts` 的原生 `GpsSample` 流，不发起任何网络请求。
2. `ZeroHundredSession` 处理起步、0–60 实时插值、0–100 终点确认与分段计算；`AccelMilestoneTracker` 监听原生 GNSS 速度触发 `accelVoice.ts`（Web Audio API 预解码 `public/audio/accel_<voice>_{60,100}.wav`，默认 `bingtang`）。
3. 有效成绩存入 `accelStore.ts`（`IndexedDB` / `localStorage`），支持展开 0–60 与 10 km/h 分段、单条删除二次确认与一键清空二次确认。

### 4.3 iOS Safari 视觉与安全区适配
- `viewport-fit=cover` + `env(safe-area-inset-top/bottom/left/right)` 完整适配 iPhone 灵动岛与底部 Home Indicator；
- 颜色、圆角、字号与排版（Inter 数字等宽 `font-variant-numeric: tabular-nums` + 系统 CJK 无衬线）直接对齐 [`../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md`](../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md)；
- 禁止浏览器双击缩放、误选文字与下拉橡皮筋滚动干扰仪表界面。
