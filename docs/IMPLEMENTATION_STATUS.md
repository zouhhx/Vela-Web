# IMPLEMENTATION_STATUS.md — Vela Web 里程碑计划与实施记录

> 基线：**v0.3.3 / Vela CE-025 浏览态相机跟随红队补丁加固基线（2027-01-03）**；对标 Android：**v3.1.1 主基线 + v3.2.11 巡航策略/车道/车标与相机平滑**。
> 纪律：**计划完成 ≠ 代码已写；单测通过 ≠ 真机可用；模拟验收 ≠ 实车道路验收。每完成一个批次须按「背景 / 实际改动 / 验证状态（严格区分证据等级）」追加记录。**

---

## 1. 状态口径（与 Android 端一致）

`尚未开始` / `正在处理` / `代码已修改，等待验证` / `已真机模拟确认（实车未验证）` / `已实车验证` / `等待产品决策` / `暂缓处理`

---

## 2. 里程碑路线（M0–M4）

| 里程碑 | 目标范围 | 验收门槛 | 状态 |
|---|---|---|---|
| **M0** | 建立 `docs/` 长期知识库（原 `web/docs/`），沉淀全部既有调研、决策、边界与架构 | 文档齐备、零密钥/零个人路径、用户确认 | ✅ **已完成** |
| **M1** | 搭建 `server/` 同域薄代理 + `client/` 骨架 + 1:1 移植全部 Android 核心纯逻辑（含零百状态机）与 Vitest 全量单测 | `npm test` 全部绿；`server/` 本地代理冒烟通过；不改动任何 Android 目录 | ✅ **代码与单测完成（真机/实车【未验证】）** |
| **M2** | 实现极简巡航主界面（160 km/h 物理弹簧 `SpeedGauge`、动态 `LimitSign`、电子眼/区间/红绿灯胶囊、全屏 `SevereEdgeGlow`）+ Safari 定位/Wake Lock + 隐藏 7 连点巡航 10 段模拟模式 | 桌面与 iPhone Safari 模拟验收 UI/动效/红光/深浅色通过 | ✅ **代码/单测与桌面模拟完成（iPhone 真机与实车【未验证】）** |
| **M3** | 实现零百加速页（自动待命、60 刻度表盘、5 音色离线 WAV 语音默认冰糖、历史展开与单删二次确认、可选加速度计辅助、零百模拟面板）+ 极简设置页 + PWA 封装（manifest / SW / 安全区） | Vitest 绿；iPhone 主屏幕 PWA 离线试听与模拟剧本通过 | ✅ **代码/单测与桌面模拟完成（iPhone 真机与实车【未验证】）** |
| **M4** | 补齐 `deploy/` 轻量部署模板（仅 Caddy + Node.js systemd），完成零密钥/目录隔离核验、公网 HTTPS 上线、高德 2.0 地图与切页动效打磨、手机真机初验、独立仓 `Velora-Web/` `v0.2.0` 收口及红队审计安全/Safari 加固（`9de1dbf`） | 公网 HTTPS 可访问、70 项单测与零密钥核验通过、手机真机验证完成；iPhone Safari 与实车项按实标注 | ✅ **公网部署、独立仓推送与红队加固完成（iPhone Safari 与实车【未验证】）** |

---

## 3. 实施记录

### 3.1 M0 — Web 端可行性评估、HTTP 巡航实测与知识库建档（2026-12-10 ~ 2026-12-11）

- **背景**：因 iOS 原生开发需 Apple 开发者账号，决定先基于公网 HTTPS 部署做 iPhone Safari / PWA 版 Velora；同时先行修正并发布了 Android v3.1.1（确立「提示与警示彻底划清」、巡航全屏红光闪烁、移除超速提示音），随后在写 `web/` 代码前先行建立对标 `project-docs/` 的长期文档体系。
- **实际产出**：
  1. 完成 iPhone Safari / PWA 功能可行性评估并确认第一版选 **方案 A**（巡航仪表 + 零百加速与离线语音 + 设置 + 隐藏模拟模式；舍弃内置导航、第一版不做地图、无超速提示音）。
  2. 经用户同意，使用本机 `horizon.ak` 对 `https://api.map.baidu.com/api_cruise/v1/detection` 发起 **2 次**合成轨迹请求，核实 `status=0`、真实下发 `camera_list`（19 / 13 条）且确认无道路限速字段与顶层 `route.lane_info=0`（*2026-12-23 实车纠偏：百度 HTTP 巡航实际在 `steps[].guidance.visual_instructions[].lane_info[]` 免费下发沿途路口车道，早期仅检查了顶层 `route.lane_info` 导致误判，已在 §3.12 完整接入*）。
  3. 在 `<工作区>/web/docs/` 下建立 8 份长期知识文档（`README.md`、`HANDOFF.md`、`PRODUCT_REQUIREMENTS.md`、`DECISIONS_AND_BOUNDARIES.md`、`ARCHITECTURE.md`、`IMPLEMENTATION_STATUS.md`、`BUG_TRACKER.md`、`OPEN_QUESTIONS.md`），未改动任何 Android 目录，未编写 `web/` 源码。
- **验证状态**：
  - **【接口实测】**：HTTP 巡航 `api_cruise/v1/detection` 2 次请求 `status=0` 返回真实 `camera_list`（注：2 次均为城市普通道路 `type=2/3/10`，未直接目击 `type=1/5/9` 携带 `speed_limit` 样本）。
  - **【设计定稿】**：方案 A 需求、技术栈与架构已成文，等待用户确认后启动 M1。
  - **【未验证】**：全部 Web 端运行表现与实车道路表现均尚未开始 / 未验证。

### 3.2 M1 — 同域薄代理 + 前端骨架 + 核心纯逻辑 1:1 移植与 Vitest 单测（2026-12-11）

- **背景**：M0 方案获批后，按里程碑 M1 启动 Web 端底座搭建与 Android v3.1.1 核心纯逻辑移植，所有改动严格收敛在 `web/` 内，不触碰任何 Android 目录与构建配置。
- **实际改动**：
  1. `web/.gitignore`：独立忽略 `node_modules/`、`dist/`、`.env`、`coverage/` 等，不改动仓库根 `.gitignore`。
  2. `web/server/`：搭建 Node.js + TypeScript 同域薄代理（`src/server.ts`、`src/index.ts`、`.env.example`），实现静态资源托管（含路径穿越防护与 SPA 回退）、`GET /api/health`（脱敏布尔值）、`GET /api/cruise/detection|refresh`、预留 `POST /api/lamp/static`、`GET /api/lamp/dynamic` 与 `WS /ws/horizon` 代理，支持 `BAIDU_SERVER_AK` 与请求头 `X-Velora-Server-Ak` 覆写及错误脱敏；配套 `test/server.test.ts`（8 项单测）。
  3. `web/client/`：初始化 Vite + React + TypeScript + Vitest 骨架，并在 `src/domain/` 1:1 移植 Android v3.1.1 全部零浏览器依赖纯逻辑模块（`models`、`coordUtil`、`locationQuality`、`speedFilter`、`distanceFormat`、`serviceFailurePolicy`、`overspeedDetector`、`intervalEngine`、`intervalTracker`、`passedCameraTracker`、`trafficLightResolver`、`roadDataMerger`、`cruiseRequestPolicy`、`cruiseUiState`、`baiduMappers`）以及 `src/domain/accel/` 零百加速全套模块（`models`、`performanceCalculator`、`zeroHundredSession`、`accelSpeedFilter`、`accelMilestoneTracker`、`accelHistoryFormatter`、`accelAssistPolicy`）；配套 4 组共 37 项 Vitest 单测。
- **验证状态**：
  - **【代码确认】**：`web/server`（`tsc`）与 `web/client`（`tsc --noEmit` + `vite build`）均零错误通过；`git status` 确认未改动任何 Android 目录或仓库外围配置；未写入任何真实密钥或本机绝对路径。
  - **【单测确认】**：`web/server` `npm test` 8/8 通过；`web/client` `npm test` 37/37 通过（合计 45 项）；编译后的 `web/server/dist/index.js` 本地启动并实测返回 `/api/health` 与 `web/client/dist/index.html`（HTTP 200）。
  - **【未验证】**：iPhone Safari / PWA 真机表现、公网 HTTPS 联调、百度真实测速电子眼/区间样本、实车 GPS 与零百实车精度等均保持【未验证】。

### 3.3 M2 — 极简巡航主界面、浏览器适配层与隐藏 7 连点 10 段模拟模式（2026-12-11）

- **背景**：M1 通过后，按里程碑 M2 完整复刻 Android v3.1.1 的极简巡航界面与设计系统（复用 `DESIGN_SYSTEM.md` 色彩、Inter 字体、物理弹簧与 `SevereEdgeGlow`），接入浏览器定位/常亮/同域巡航代理，并移植隐藏 7 连点 10 段巡航模拟剧本，全部收敛在 `web/client/` 内。
- **实际改动**：
  1. **字体与设计 Token（`web/client/public/fonts/`、`src/ui/theme/`）**：复用 Android 6 字重 Inter 子集 `.ttf`（零 CDN 依赖），落地 `tokens.ts`（明暗 `SlmColors`、`GaugeSpring` 物理积分器、统一同步相位 `computeSeverePulseAlpha`）与 `global.css`（安全区、禁缩放/误选、`prefers-reduced-motion`）。
  2. **浏览器服务适配层（`src/services/`）**：实现 `settingsStore.ts`（`localStorage` 持久化）、`wakeLock.ts`（iOS 16.4+ Screen Wake Lock + 前台自动续锁）、`geolocation.ts`（`watchPosition` + 2.5s 防闪断 hold + `visibilitychange` 切回前台重启并清陈旧快照）、`cruiseProvider.ts`（对接 `/api/cruise/*`、`PassedCameraTracker`、`IntervalTracker`、60s 冷却与 `ServiceFailurePolicy`）。
  3. **巡航核心视觉组件与页面（`src/ui/components/`、`src/ui/screens/`、`src/demo/`）**：
     - `SpeedGauge.tsx`（160 km/h 满表 rAF 物理弹簧 Canvas、无定位 `—` 呼吸占位、同步红闪 + `StatusBadge`）；
     - `LimitSign.tsx`（沿 160 km/h 弧线动态定位 `GaugeWithSign`，对称安全余量防裁切、3 位数自适应字号）；
     - `SevereEdgeGlow.tsx`（`pointer-events: none` 100% 触摸穿透全屏四边红光，与表盘/均速圆盘同频呼吸）；
     - `IntervalAvgCircle.tsx`、`CameraCapsule.tsx`、`TrafficLightCapsule.tsx`（250ms 墙钟翻相 + 多方向矢量化箭头）、`SlmControls.tsx`；
     - `CruiseLayoutMetrics.ts` + `CruiseContent.tsx`（竖屏主表固定居中、底部三档贴底自适应与极端并发均速+多灯并排）；
     - `SettingsScreen.tsx`（超速阈值、保持屏幕常亮、外观模式深/浅/跟随系统、关于页版本号 7 连点 3 秒窗口解锁开发者选项）；
     - `cruiseDemoScenario.ts` + `CruiseDemoScreen.tsx`（10 段巡航演示剧本与可折叠顶部控制条）。
  4. **单测补充**：新增 `src/demo/cruiseDemoAndLayout.test.ts`（6 项单测，覆盖 10 段剧本红线、三档并发排布与物理弹簧收敛）。
- **验证状态**：
  - **【代码确认】**：`web/client` `tsc --noEmit` + `vite build` 零错误通过；`git status` 确认未改动任何 Android 文件。
  - **【单测确认】**：`web/client` `npm test` 43/43 通过，`web/server` `npm test` 8/8 通过（合计 51 项）。
  - **【桌面模拟确认】**：通过本机 `web/server` + 桌面浏览器 `390×844` 竖屏视口完整实测主页占位态、设置 7 连点解锁、10 段剧本（含普通超速无红光、单点严重超速四边红光、并发三方向红绿灯+均速圆盘+区间胶囊无重叠、高速 120 限速无裁切、控制条折叠/点击退出）与深/浅色模式切换，控制台零报错；期间发现并修复了居中浮层 `transform` 被入场动画覆盖导致控制条右偏及 3 位数限速牌字号偏紧 2 处问题后二次复验通过。
  - **【未验证】**：iPhone Safari / 主屏幕 PWA 真机表现、真机 Wake Lock / 前台恢复与实车道路 GPS/电子眼/区间均保持【未验证】。

### 3.4 M3 — 按需 rAF 优化、缓存分层、零百加速与离线语音、完整设置页与 PWA 封装（2026-12-11）

- **背景**：M2 通过后，按确认方案在 M3 落地三项前置收敛（按需启停 rAF 省电优化、`manifest.webmanifest` 纳入 `no-cache` 与静态缓存分层、前端保持纯 HTTP 巡航并同步文档），同时完成零百加速页、5 套离线 WAV 语音、历史展开与二次确认、可选加速度计辅助、零百 5 场景模拟、数据服务与密钥页以及 PWA 封装。
- **实际改动**：
  1. **省电与静态缓存优化**：
     - `SevereEdgeGlow.tsx`、`SpeedGauge.tsx`、`LimitSign.tsx`、`IntervalAvgCircle.tsx` 及新增 `AccelGauge.tsx` 统一改为**按需启停 rAF**（动画收敛且无呼吸态时自动停帧，非严重超速期 `SevereEdgeGlow` 0 CPU/GPU）；
     - `web/server/src/server.ts` 调整静态 `Cache-Control`：`.html`、`sw.js`、`manifest.webmanifest` 为 `no-cache`，仅 `/assets/*` 为 `immutable`，其余无哈希静态资源为 `max-age=86400`，并补齐 `web/server/test/server.test.ts` 断言。
  2. **零百加速服务与 PWA 资产**：
     - 复制 Android 10 个预制离线 WAV 至 `web/client/public/audio/`；生成 `apple-touch-icon.png` / `icon-192.png` / `icon-512.png` / `icon.svg`，落地 `manifest.webmanifest` 与 `sw.js`（预缓存前端壳、6 字重 Inter 字体与 10 个 WAV，`/api/*` 与 `/ws/*` 直通不缓存），并在 `index.html` 与 `main.tsx` 完成注册；
     - 实现 `accelVoice.ts`（Web Audio 离线解码 + 首次点击静默解锁，默认「冰糖」）、`accelSensor.ts`（仅用户点击开启开关时调用 iOS `DeviceMotionEvent.requestPermission()`）、`accelStore.ts`（`localStorage` 历史持久化）与 `accelDemoTimelines.ts`（5 场景合成剧本）。
  3. **零百加速页与完整设置/密钥页**：
     - `SlmControls.tsx` 新增 `SlmDialog`（24px 同心卡片 + 40% scrim）及 `SlmTopBar` 右侧插槽；
     - 实现 `AccelGauge.tsx` 与 `AccelScreen.tsx`（进页自动待命、60 km/h 刻度点、绿点就绪、实时 `0–60`、`ScoreStrip`、`<40 km/h` 静默重置、历史摘要与展开 10 分段、单删/清空 `SlmDialog` 二次确认、隐藏 7 连点解锁的 5 场景模拟与 5 音色试听器）；
     - 补齐 `SettingsScreen.tsx`（「工具与服务」：零百加速、零百音色、加速度计辅助、数据服务与密钥）与 `DataServicesScreen.tsx`（本机服务端 AK 覆盖/恢复确认 + 如实标注 HTTP 巡航实时状态与超视距/红绿灯「预留（未启用）」），并在 `ARCHITECTURE.md` 同步现状。
  4. **单测补充**：新增 `src/services/accelServices.test.ts`（4 项单测，覆盖 5 音色资产映射、AK 脱敏、历史持久化与 3 条零百模拟剧本贯通真实 `ZeroHundredSession`）。
- **验证状态**：
  - **【代码确认】**：`web/server`（`tsc`）与 `web/client`（`tsc --noEmit` + `vite build`）零错误通过；`git status` 确认零 Android 目录改动。
  - **【单测确认】**：`web/server` `npm test` 8/8 通过，`web/client` `npm test` 47/47 通过（合计 55 项）。
  - **【桌面模拟确认】**：通过本机 `web/server` + 桌面浏览器 `390×844` 竖屏视口实测 `/manifest.webmanifest` 与 `/sw.js`（HTTP 200 + `no-cache`）、离线 WAV 试听（HTTP 200）、设置与数据服务 AK 覆盖/恢复弹窗、零百「标准 0–100」完整跑通（`4.9 s` / `0–60: 2.8 s` / `0.58 G` / 10 分段展开）及单删二次确认清空，零控制台报错；期间捕获并修复了模拟剧本并行 `setTimeout` 抖动导致 2000ms 静止确认偶发不足及 5 场景标签条横向滚动条问题，二次复验全部通过。
  - **【未验证】**：iPhone Safari / 主屏幕 PWA 真机表现、断网离线启动与离线试听、真机 `DeviceMotionEvent.requestPermission()` 弹窗、车载蓝牙/CarPlay 混音与实车 0–100 精度均保持【未验证】。

### 3.5 M4 前半段 — Caddy + systemd 轻量部署模板落地与零密钥/隔离/构建复验（2026-12-11）

- **背景**：按已拍板约束（WQ-04 仅做 Caddy + Node.js systemd 直接运行模板；WQ-07 暂不动根 `README.md` 与 `project-docs/`），先行落地 `web/deploy/` 模板并执行全量卫生核验与构建/单测复验，待用户确认后再做 `web/` Git 提交与公网部署。
- **实际改动**：
  1. `web/deploy/Caddyfile.example`：公网 HTTPS 自动 TLS 反向代理模板（含 `zstd`/`gzip`、基础安全头、`reverse_proxy 127.0.0.1:3000` 及 WebSocket 透传）。
  2. `web/deploy/velora-web.service.example`：Node.js 20+ 单进程 systemd 守护单元模板（`EnvironmentFile` 读取独立 `.env`、`NoNewPrivileges`、`PrivateTmp`、故障自动重启）。
  3. `web/deploy/DEPLOY.md`：极简部署说明（拉取与构建、`.env` 权限配置、systemd 启动、Caddy 校验与重载、日常更新、日志排查及真机验收指引）。
  4. `web/docs/` 状态同步：更新 `HANDOFF.md`、`IMPLEMENTATION_STATUS.md`、`ARCHITECTURE.md`、`README.md`、`PRODUCT_REQUIREMENTS.md`、`OPEN_QUESTIONS.md`，严格区分模板已落地与公网/真机/实车【未验证】。
- **验证状态**：
  - **【代码确认】**：`web/server`（`npm run typecheck` + `npm run build`）与 `web/client`（`npm run typecheck` + `npm run build`）均零错误通过；全量扫描 `web/` 文本文件未检出真实密钥、`.env` 实体文件或个人本机绝对路径；`git status` 确认未改动任何 Android 目录、`app/`、Gradle、根 `.gitignore`、根 `README.md` 或 `project-docs/`。
  - **【单测确认】**：`web/server` `npm test` 8/8 通过，`web/client` `npm test` 47/47 通过（合计 55 项）。
  - **【未验证】**：`web/deploy/` 模板在真实 Linux VPS 上的 systemd/Caddy 实机部署、公网 HTTPS 访问、iPhone Safari / 主屏幕 PWA 真机模拟验收（`WEB-V01`~`WEB-V05`）及全部实车道路验证（`WEB-R01`~`WEB-R05`）均保持【未验证】。

### 3.6 M4 迭代 — GPU 切页转场、纯 GPU 红光与 1:1 Android 小地图/大地图展开及「去导航」（2026-12-11）

- **背景**：`84ce9e8` 推送并在公网 Ubuntu VPS（Caddy + systemd）首次跑通 HTTPS `/api/health` 后，用户在安卓手机真机试用时反馈「切页硬切」，并决定按 Android v3.1.1 视觉基准补齐「右上角羽化小地图 → 临界阻尼弹簧展开大地图 + 顶栏『去导航』外跳原生导航 App」。
- **实际改动**：
  1. **服务端与部署模板（`web/server/`、`web/deploy/`）**：新增可选 `BAIDU_BROWSER_AK` 环境变量与 `GET /api/config` 下发接口（`no-store`，不泄露服务端 AK）；`Caddyfile.example` 将 `Referrer-Policy` 调整为 `strict-origin-when-cross-origin` 以兼容百度浏览器端 AK 的 Referer 白名单校验；新增 `server.test.ts` 第 9 项单测。
  2. **动效与渲染优化（`tokens.ts`、`global.css`、`SevereEdgeGlow.tsx`、`App.tsx`）**：缓存 `prefersReducedMotion()` 避免 rAF 每帧调用 `matchMedia`；`SevereEdgeGlow` 改造为纯 GPU 静态渐变 + inset 描边 + 仅动画 `opacity`（零每帧全屏 Canvas 重绘）；`App.tsx` 改造为稳定 key 的 GPU 推入/弹出切页堆栈（主巡航/地图壳常驻不重建）。
  3. **1:1 Android 地图与外跳导航（`MapBackdrop.tsx`、`BaiduMapView.tsx`、`MapTransitionLayer.tsx`、`externalNav.ts`、`DataServicesScreen.tsx`、`settingsStore.ts`）**：
     - 1:1 移植 `homeScale = 0.38`、`MapTransitionSpring(1.0, 170)`、`HOME_MAP_ZOOM = 18` → `detailMapZoom = 16.604` 视觉比例尺连贯公式、CSS `mask-image` 羽化边缘与 `MapBackdrop` 几何降级底纹；
     - 接入 `BMapGL` 活地图（WGS-84 → BD-09 蓝点定位、精度死区跟随、浅色默认/深色自定义 `styleJson`、展开态实时路况开关与一键归中）；
     - 顶栏中胶囊设为「去导航」：`externalNav.ts` 按平台提供外跳入口（iOS：Apple 地图 / 高德 / 百度；Android：系统导航选择器 `geo:` 自动列出已装 App + 高德 / 百度）；
     - 设置「数据服务与密钥」新增可选浏览器端地图 AK 本机覆盖/恢复，新增 `mapAndNav.test.ts` 4 项单测。
- **验证状态**：
  - **【代码确认】**：`web/server` 与 `web/client` `typecheck` + `build` 零错误；全量扫描零真实密钥/零个人路径；零 Android 目录改动。
  - **【单测确认】**：`web/server` `npm test` 9/9 通过，`web/client` `npm test` 51/51 通过（合计 60 项）。
  - **【公网冒烟】**：前一版本 `84ce9e8` 已在公网 HTTPS 服务器跑通 systemd + Caddy 自动 TLS 与 `/api/health`。
  - **【未验证】**：本批切页转场、纯 GPU 红光、`BMapGL` 浅/深色底图与展开比例尺同步、「去导航」外跳在 Android/iPhone 真机上的实际表现，以及全部实车路测项均保持【未验证】。

### 3.7 M4 收尾 — 公网真机反馈迭代、切换高德 JS API 2.0 与纯 CSS 合成线程展开（2026-12-11，`fbf6e0b` → `8e4f3c8` → `362b24a` → `26e9114`）

- **背景**：`d0ec05d` 上线公网服务器并在 Android 手机 Chrome 真机连续实测后，依次暴露出 5 项体验问题：有 AK 加载前出现虚假底纹、`—` 切 `0` 硬切、小地图与大地图层级/首次展开空白瓦片、百度 `BMapGL` 手机端分辨率偏虚与手感偏涩、离手后展开与惯性掉 ~60Hz。本批次逐轮定位根因并完成收尾优化。
- **实际改动**：
  1. **加载态与读数过渡（`fbf6e0b`）**：有实时地图 Key 时加载前改纯页面底色（无虚假 `MapBackdrop`）；`SpeedGauge` 增加 `—` 淡出微缩 + 实时数字弹簧淡入过渡。
  2. **零跳变与首次展开零空白（`8e4f3c8`）**：彻底取消对 WebGL 地图容器的 `scale(0.38)`，让画布自首帧起始终保持 `100% × 100%` 预载全屏瓦片，并统一小地图与大地图相机高度，消除首次展开空白网格与 LOD 跳档。
  3. **切换高德 JS API 2.0 + 纯 GPU 静态双羽化层（`362b24a`）**：
     - `web/server` 新增 `AMAP_JS_KEY`、`AMAP_SECURITY_JS_CODE` 及官方同域 `/_AMapService/*` 代理（服务端注入 `jscode`，绝不暴露浏览器）与 `server.test.ts` 第 10 项单测；`sw.js` 放行 `/_AMapService` 不缓存；
     - 新增 `AMapView.tsx`（`AMAP_DEFAULT_ZOOM = 16.2`、`whitesmoke`/`dark` 主题、GCJ-02 矢量 SVG 蓝点、`touchZoomCenter: 0`、实时路况图层、`complete` 淡入；保留 `BaiduMapView` 回退）；
     - 地图容器补 `touch-action: none`；`MapTransitionLayer` 用静态双羽化层替代每帧重写 `mask-image`；数据服务页显示当前底图引擎状态。
  4. **纯 CSS 合成线程展开过渡（`26e9114`）**：删除 `MapTransitionLayer` 展开/收起的 JS `requestAnimationFrame` 循环，全面改为声明式纯 CSS `transition`（`560ms cubic-bezier(0.22, 1, 0.36, 1)` + `onTransitionEnd` 解锁交互），收起态保持 `pointerEvents: 'none'`，并记入 `WEB-B13` 平台边界。
- **验证状态**：
  - **【代码确认】**：`web/server` 与 `web/client` `typecheck` + `build` 零错误；全量扫描确认零真实密钥/IP/个人路径；零 Android 目录改动。
  - **【单测确认】**：`web/server` 10/10 + `web/client` 51/51，合计 **61/61 全绿**。
  - **【公网部署确认】**：公网 Ubuntu VPS（Node.js systemd + Caddy 自动 TLS）跑通 `/api/health`、`/api/config` 与 `/_AMapService/*` 代理。
  - **【Android Chrome 真机实测确认】**：用户真机确认高德 2.0 清晰度与视觉观感明显优于百度且达标、小地图与大地图比例尺/层级一致、首次展开零空白、贴屏拖动流畅 120Hz；纯 CSS 合成线程改造后离手展开略有改善但变化不明显，确认受 Android LTPO / ROM 离手刷新率调度硬边界限制（`WEB-B13`）。
  - **【未验证】**：iPhone Safari / 主屏幕 PWA 全量真机验收（当前无 iOS 设备）、零百离线语音/断网 PWA/常亮完整真机流程，以及全部实车道路测试（`WEB-R01`~`WEB-R05`）一律维持【未验证】。

### 3.8 独立仓收口与红队审计安全 / Safari 加固（2026-12-15 ~ 2026-12-16，`e3c7752` → `9de1dbf`）

- **背景**：工作区重组将原 `SpeedLimitMeter/web/` 独立为平级目录 `Velora-Web/`，版本统一至 `0.2.0` 并建立独立 Git 仓库（`e3c7752`）；随后结合外部红队审计并经源码逐条核实，在保持「公网无口令、打开即用」的前提下，集中修复公网代理安全漏洞、iPhone Safari / 移动端真实使用盲区及区间胶囊跨端文案漂移（`9de1dbf`）。
- **实际改动**：
  1. **服务端公网安全防护（`server/src/server.ts`、`index.ts`、`.env.example`、`test/server.test.ts`）**：
     - 根治 `/_AMapService/*` 协议相对路径（`//外部主机`）SSRF 与 `jscode` 外泄，限制白名单前缀（`/v4/map/`、`/v3/vectormap`、`/v3/config/`、`/v3/traffic/`）、二次校验 `origin`/`pathname` 并禁用上游自动跳转（`redirect: 'manual'`）；
     - 新增有界内存按 IP 限流（读取回环 Caddy 最末 `X-Forwarded-For` 防伪造头）、显式跨站 `Origin`/`Referer` 拦截（403）及 `/api/cruise/*` 参数长度/格式校验；
     - 新增 `ENABLE_RESERVED_PROXIES`（默认 `false`）关闭未启用的 `/api/lamp/*` 与 `/ws/horizon` 公网暴露，普通 HTTP 访问 `/ws/*` 返回 `404`；预留开启态补齐 WS 连接上限（16 总 / 2 单 IP）与 16 KB `maxPayload`。
  2. **iPhone Safari 与移动端盲区修复（`client/src/`）**：
     - 新增 `domain/accel/accelGnssAdapter.ts`：仅在静止待命态（`WAITING_STANDSTILL`/`WAITING_LAUNCH`）且 `GOOD` 定位新鲜 + 位移低速（`≤2.5 m/s`）时，为 iOS 静止 `coords.speed === null` 合成 `0 m/s` 静止基准，`RUNNING` 阶段仍严格要求真实 `hasSpeed`；
     - `CruiseContent` + `CruiseLayoutMetrics.computePortraitCruiseGeometry` 扣除 `env(safe-area-inset-*)` 内框尺寸，消除 iPhone 刘海/Home 条下底部胶囊与固定表盘重叠；
     - `LocationQuality.ageMs` 改取 `Math.max(elapsedAge, wallAge)` 捕获 Safari 缓发旧点；`GeolocationService` 在拒权时 `clearWatch()`、过期时清 `latestSample`；`MapTransitionLayer` 改用 `cruiseState.hasPosition` 且 `AMapView`/`BaiduMapView` 失锁显式移除蓝点；
     - `/api/config` 增加 8s 超时、1 次自动重试与 `loading/ready/error` 三态（加载期无 `MapBackdrop` 闪烁，数据服务页显示「检查中」），SDK 失败通过 `onLoadFailed` 自动回退（高德 → 百度 → `MapBackdrop`）；
     - `AccelVoicePlayer` 提升至 `App` 根部并在点击「零百加速」的同步手势中预解锁 `AudioContext`（含 1 帧静音预热）；
     - `WebCruiseProvider` 增加 12s 客户端 fetch 超时（`/api/health` 8s）、tick 同点去重及 `resetSession()` 复位 `ACTIVE`/`CONNECTING` → `IDLE`。
  3. **跨端区间文案对齐（`cruiseUiState.ts`、`cruiseDemoScenario.ts`）**：抽出 `INTERVAL_ENDING_THRESHOLD_M = 500` 与 `intervalInsideLabel`，`INSIDE` 剩余 `>500m` 显示「区间测速」、`≤500m` 切「区间测速结束」。
- **验证状态**：
  - **【代码确认】**：`server/` 与 `client/` `typecheck` + `build` 零错误，版本号全量统一为 `0.2.0`，全量零密钥/零 IP/零个人路径核验通过。
  - **【单测确认】**：`server/` 14/14 + `client/` 56/56，合计 **70/70 全绿**。
  - **【未验证】**：本批次加固后的公网 VPS 拉取更新、全部 iPhone Safari / 主屏幕 PWA 真机项（`WEB-V01`~`WEB-V06`）与全部实车道路项（`WEB-R01`~`WEB-R05`）一律维持【未验证】。

### 3.9 首屏高德小地图冷启动并行提速（2026-12-16，对齐 `Velora-AMap` 策略）

- **背景**：手机真机实测冷打开网页至右上角高德小地图显露约需 ~3s，经链路排查与对照 `Velora-AMap` 思路，确认主要耗时来自 5 段串行等待（`/api/config` RTT → 动态插高德脚本 → 硬编码南京坐标空建图 → `maximumAge: 0` 冷定位 → 二次跳坐标重拉瓦片）。
- **实际改动**：
  1. **服务端 HTML 内联配置与高德预加载（`server/src/server.ts`、`client/index.html`、`client/src/App.tsx`）**：托管 `index.html` 时将公开配置 `window.__VELORA_CONFIG__`（绝不含服务端 AK 或 `jscode`）、`window._AMapSecurityConfig` 与 `async` 高德 JS API 2.0 `<script id="velora-amap-sdk">` 直接内联进 `<head>`（叠加 `<link rel="preconnect" href="https://webapi.amap.com">`）；`App.tsx` 首帧同步读配置跳过 `/api/config` RTT；`/_AMapService/v4/map/` 上游缺省缓存头时补 `private, max-age=3600`。
  2. **双路并行定位（`domain/models.ts`、`domain/locationQuality.ts`、`services/geolocation.ts`）**：`GeolocationService.start()` 在启动高精度 `watchPosition` 同时并行发起 `getCurrentPosition({ enableHighAccuracy: false, maximumAge: 120_000, timeout: 4_000 })` 系统近 2 分钟种子；种子打标 `isCachedSeed: true` 且剥离 `hasSpeed`/`hasBearing`，`LocationQuality.tierOf` 硬限最高 `APPROXIMATE`，仅放行小地图出图，严格阻断进入车速表、巡航接口、超速警示与零百加速。
  3. **真坐标一次性建图 + 路况懒加载（`ui/components/AMapView.tsx`）**：复用服务端预载的在途 `<script>` 不重复下载；取消硬编码南京坐标空建图，改在 `sdkReady && hasInitialPos` 同时就绪时直接以真实 GCJ-02 坐标 + `16.2` 一步建图（并关闭 `showBuildingBlock`/`showIndoorMap`）；预热容器改用 `opacity: 0.001`；`AMap.TileLayer.Traffic` 延后至首次 `expanded && trafficEnabled` 时懒创建。
- **验证状态**：
  - **【代码确认】**：`server/` 与 `client/` `typecheck` + `build` 零错误，零密钥/零绝对路径/零真实域名与 IP 核验通过。
  - **【单测确认】**：`server/` 14/14（新增 HTML 注入零密钥与 `/v4/map/` 缓存头断言）+ `client/` 56/56（新增 `isCachedSeed` 严格阻断车速/巡航/零百断言），合计 **70/70 全绿**。
  - **【未验证】**：公网 VPS 拉取后的手机冷启动实测耗时、全部 iPhone Safari 真机项（`WEB-V01`~`WEB-V06`）与实车项（`WEB-R01`~`WEB-R05`）均维持【未验证】。

### 3.10 产品更名 Vela 与仪表弧 2.0 新图标落地（2026-12-21）

- **背景**：三端统一由 Velora 更名为 **Vela**（GitHub 仓已更名为 `github.com/zouhhx/Vela-Web`），同步替换新图标（D · 仪表弧 2.0，纯白 `#FFFFFF` 底 + 电光蓝 `#1E5BFF → #3B82FF`）。
- **实际改动**：
  1. 替换 `client/public/icons/icon.svg` 为仪表弧 2.0 精确矢量规格，并同源生成不透明白底 `icon-512.png`（512×512）、`icon-192.png`（192×192）、`apple-touch-icon.png`（180×180）；
  2. 升级 `client/public/sw.js` `CACHE_NAME` 至 `velora-web-v3` 以强制刷新客户端旧缓存图标（保留既有缓存策略）；
  3. 同步 `client/index.html`（`<title>` 与 `apple-mobile-web-app-title`）、`client/public/manifest.webmanifest`（`name`/`short_name`，保留 `#000000` 背景与主题色）、`client/src/ui/screens/SettingsScreen.tsx`（展示名 `Vela` 与 `github.com/zouhhx/Vela-Web`）及 `docs/` 现行热文档；
  4. 严格保留所有内部存储键（`velora_web_settings_v1`、`velora_web_accel_records_v1`）、请求头（`X-Velora-Server-Ak`）、`window.__VELORA_CONFIG__`、`externalNav.ts` 及 `deploy/` 既有 VPS 路径与 systemd 服务名不变。
- **验证状态**：
  - **【代码与资产确认】**：`server/` 与 `client/` `typecheck` + `build` 零错误，3 张 PNG 尺寸与 24-bit 不透明白底核验通过；
  - **【单测确认】**：`server/` 14/14 + `client/` 56/56，合计 **70/70 全绿**；
  - **【未验证】**：真机浏览器与 iOS/Android 主屏幕 PWA 安装后的新图标与名称观感【未验证】。

### 3.11 CE-011 隐藏态动画与定时器门控（2026-12-23）

- **背景**：对照跨端问题台账 `CE-011`，常驻底层主页 `CruiseContent` 在大地图展开稳态或子页（设置、零百、模拟演示等）覆盖时仍保持挂载，未向内部 `SpeedGauge`、`LimitSign`、`IntervalAvgCircle` 与 `TrafficLightCapsule` 透传可见性，导致未锁速呼吸/严重超速红闪 rAF、250ms 红绿灯倒计时与黄闪无限 CSS 动画在隐藏态持续空转；同时大地图顶栏常驻的第二个 `TrafficLightCapsule` 也缺活跃态门控。
- **实际改动**：
  1. **可见性透传与层活跃度收敛（`App.tsx`、`MapTransitionLayer.tsx`、`CruiseContent.tsx`）**：`App` 将 `shellVisible = activeEntries.length === 0` 传入 `MapTransitionLayer`；抽出纯函数 `resolveMapLayerActivity` 分别产出 `cruiseVisible`（大地图展开淡出过渡期保持存活，稳态 `mapSettled` 或子页覆盖后暂停，收起/返回瞬间恢复）与 `mapChromeActive`（仅大地图展开且无子页覆盖时激活），分别透传给主页 `CruiseContent` 与大地图顶栏 `TrafficLightCapsule`；
  2. **隐藏态停帧与恢复对齐（`SpeedGauge.tsx`、`LimitSign.tsx`、`IntervalAvgCircle.tsx`）**：新增 `visible` 属性与纯判断函数 `shouldSpeedGaugeContinueRaf` / `shouldIntervalAvgContinueRaf`，隐藏时立即取消在途 rAF 并将内部动画目标同步归位，切回可见时首帧即刻绘制最新状态无旧值闪烁；
  3. **红绿灯停表不清空行（`TrafficLightCapsule.tsx`）**：新增 `active` 属性与 `shouldTrafficLightTick`，`active === false` 时停止 `250ms` `setInterval` 并移除 `.slm-flashing-yellow` 无限动画但不清空已解析行，恢复 `active === true` 时立即按当前墙钟刷新；
  4. **单测与台账同步（`mapAndNav.test.ts`、`CROSS_END_REGISTRY.md`）**：新增 3 项单测覆盖层活跃度状态机、rAF 门控与红绿灯停表保行行为，并更新跨端台账 Web 列。
- **验证状态**：
  - **【代码确认】**：`client/` 与 `server/` `typecheck` + `build` 零错误；
  - **【单测确认】**：`client/` 59/59 + `server/` 14/14，合计 **73/73 全绿**；
  - **【未验证】**：真机展开大地图与子页切换的能耗与过渡表现【未验证】。

### 3.12 巡航态车道展示（对齐 Android v3.2.6）与 CE-013 底部三档分档重构（2026-12-23）

- **背景**：2026-12-23 百度端真车实测确认免费 HTTP 巡航（`/api_cruise/v1/detection|refresh`，参数 `ext_info=20` 与 Web 现行服务端白名单完全一致）会在 `result.routes[i].steps[].guidance.visual_instructions[].lane_info[]` 下发准确的多路口车道数据；同时跨端台账 `CE-013` 指出 `resolveCruiseLowerMetrics` 的 `belowHeight < 225` 一刀切会把常见直屏手机的单/双底部组件误压入 `COMPACT` 档。本轮一并补齐 Web 端巡航车道全链路并修复 `CE-013`。
- **实际改动**：
  1. **多路口车道解析与顺向路由校验（`models.ts`、`baiduMappers.ts`、`roadDataMerger.ts`）**：新增 `CruiseLaneSegment` 缓存整条预测路线的沿途路口（保留 `position`/`hide_position`/`vi.position` 与间距 `≥15m` 的 `approachBearingDeg`），继续反转 `lanes`（右→左 转为 左→右）并忽略盲猜 `highlight`；新增 `selectHeadingAlignedRoute` 按 `steps[].path` 起始段航向校验多候选路由，严禁从交叉支路候选借用车道；
  2. **1Hz 车道跟踪与轨迹/刷新对齐（`cruiseLaneTracker.ts`、`cruiseRequestPolicy.ts`、`cruiseProvider.ts`）**：新增 `CruiseLaneTracker`（500m 展示上限、按停止线选下一路口、行驶 `≥1.5 m/s` 时停止线落车后 `>20m` 且 `≥110°` 或偏航 `≥65°` 即时淘汰、静止 `<1.5 m/s` 防误消、同直路 `<40°`/`≤45s` 空回包平滑保留），在 `WebCruiseProvider` 中即使 `camera_list` 为空也 1Hz 推进；`CruiseRequestPolicy` 新增转弯提前刷新（`≥5 km/h`、`≥8s`、`≥40m`、航向差 `≥45°`）；`point_list` 上限收紧至 12 点并实现转弯 `≥50°` 满 3 点裁剪旧路点（`pruneTrackAfterTurn`）；
  3. **巡航 `LaneGuide` 与 CE-013 布局重构（`LaneGuide.tsx`、`CruiseLayoutMetrics.ts`、`cruiseUiState.ts`、`CruiseContent.tsx`、`cruiseDemoScenario.ts`）**：落地白底黑箭头等权巡航车道卡片（按 CE-004 落实 `FORK_BOTH` `1.28:1` 宽画布、`armY=0.57`、`h*0.105` 描边与三向单格最小宽 `iconWidth+14`）；重构 `resolveCruiseLowerMetrics` 去除 `<225` 一刀切，按实际槽位数与 `showAvg` 分档，使 360×780 / 390×844 常见手机单/双非均速组件进 `SPACIOUS`（车道 `68×58 / 58×50 / 48×42`、`0.64` 箭头占比）并守住四项极限并发不裁切；同步接入隐藏 7 连点 10 段演示剧本；
  4. **单测与文档/台账同步（`baiduAndPolicy.test.ts`、`cruiseDemoAndLayout.test.ts`、`mapAndNav.test.ts`、`docs/`、`CROSS_END_REGISTRY.md`）**：新增 5 组单测覆盖顺向路由校验、`CruiseLaneTracker` 状态机、转弯提前刷新、12 点转弯裁点、无电子眼 1Hz 车道推进、CE-013 三档与 `LaneGuide` `FORK_BOTH` 渲染，并更正各文档中关于“HTTP 巡航无车道”的旧结论。
- **验证状态**：
  - **【代码确认】**：`client/` 与 `server/` `typecheck` + `build` 零错误，版本号升级至 `0.3.0`，全量零密钥/零绝对路径/目录隔离核验通过；
  - **【单测确认】**：`client/` 64/64 + `server/` 14/14，合计 **78/78 全绿**；
  - **【未验证】**：Web 端巡航车道真机视觉观感、CE-013 常规与极限并发排版真机实测及实车 1Hz 车道推进/过线消除/转弯提前刷新均维持【未验证】。

### 3.13 CE-024 配额收敛、CE-023 巡航车道去 500m 门控与 CE-019 车标纯显示层补间（2026-12-29）

- **背景**：核对跨端台账新增 `CE-019`–`CE-024` 后，确认 Web 端存在三项可独立落地的实效问题：HTTP 巡航刷新过密易耗尽共用百度 AK 日配额（`CE-024`）、巡航车道 `500m` 门控出现过晚且非空缓存缺过期与偏航回退保护（`CE-023`）、以及大小地图定位蓝点按 1Hz GPS 回调瞬跳（`CE-019`）。
- **实际改动**：
  1. **CE-024 配额收敛（`cruiseRequestPolicy.ts`）**：常规移动间隔由 `30s` 收敛至 `60s`，`detectionStaleMs` 同步由硬编码 `60s` 放宽至 `120s`（防止每次 60s 常规刷新误退回 `/detection`），补齐高速档（`≥80 km/h`、`≥30s`、`≥800m`），转弯提前刷新收敛至 `≥15s / ≥80m / ≥50°`，静止无数据重试放宽至 `90s`；
  2. **CE-023 巡航车道去门控与陈旧保护（`cruiseLaneTracker.ts`）**：取消 `500m` 硬截断（默认 `maxRangeM = Infinity`）令有效前方路口车道提前展示且跨 500m 零闪烁；新增非空缓存过期保护 `CRUISE_LANE_SEGMENT_MAX_AGE_MS = 150s`；缺失 `approachBearingDeg` 时回退 `cachedRoadBearingDeg` 校验偏航 `≥65°` 即时清除；将 `CRUISE_LANE_SAME_ROAD_HOLD_MAX_MS` 同步调至 `90s` 以匹配 60s 新刷新周期（仍严守 `<1.5 m/s` 等红灯不误消）；
  3. **CE-019 纯显示层蓝点补间（`browseCarMarkerSmoother.ts`、`AMapView.tsx`、`BaiduMapView.tsx`、`MapTransitionLayer.tsx`）**：新增 `BrowseCarMarkerSmoother` 仅在地图渲染层做线性补间（仅 `0.8–200m` 且间隔 `≤5s` 平滑，耗时随 GPS 节拍自适应 `350–1500ms`，插值坐标绝不回流至车速/电子眼/车道或相机跟随逻辑），并联动 `shellVisible`、`document.hidden` 与 `prefers-reduced-motion` 在遮挡/切后台/减弱动态时立即停帧归位；
  4. **单测与台账同步（`baiduAndPolicy.test.ts`、`mapAndNav.test.ts`、`CROSS_END_REGISTRY.md`）**：更新并新增 CE-024、CE-023 与 CE-019 单测，更新跨端台账 Web 列。
- **验证状态**：
  - **【代码确认】**：`client/` 与 `server/` `typecheck` + `build` 零错误，版本号升级至 `0.3.1`；
  - **【单测确认】**：`client/` 67/67 + `server/` 14/14，合计 **81/81 全绿**；
  - **【未验证】**：实车配额消耗频率、去 500m 门控后的远距车道体验及大小地图蓝点补间观感均维持【未验证】。

### 3.14 GitHub Actions 自动校验与受限 SSH 部署上线（2026-12-29，`5a4e126` → `1b67cc5`）

- **背景**：将原本手动登录 VPS 拉取、构建、修权限与重启的更新流程自动化，同时避免任何服务器 IP、密码或私钥进入 Git 仓库或对话记录。
- **实际改动**：
  1. **CI/CD Workflow（`.github/workflows/deploy.yml`）**：监听 `main` 分支对 `client/**`、`server/**`、`.github/workflows/deploy.yml` 的推送（纯文档提交不触发）并支持手动 `workflow_dispatch`；配置 `concurrency` 防并发部署；先执行 `verify`（Node 20 下 `client` + `server` `npm ci` / `typecheck` / `test` / `build`），全绿后再执行 `deploy` 通过 GitHub Secrets（`VPS_HOST`、`VPS_SSH_KEY`，兼容原始 PEM 与 base64 编码规避网页终端折行）SSH 触发远端部署；
  2. **VPS 受限部署脚本与专用密钥（服务端运维配置，不入库）**：在 VPS 落地 `/usr/local/bin/deploy-velora-web.sh`（执行 `/opt/velora-web` `git pull --ff-only`、双端 `npm ci && npm run build`、`chown -R velora:velora`、`chmod 600 server/.env`、`systemctl restart velora-web` 与 `curl -fsS http://127.0.0.1:3000/api/health`），并在 `authorized_keys` 中通过 `command="/usr/local/bin/deploy-velora-web.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty` 将专用 ed25519 密钥锁定为仅可执行部署脚本（不可获取交互式 Shell）。
- **验证状态**：
  - **【公网部署与 CI 实跑确认】**：GitHub Actions Run #2（`1b67cc5`）实跑全绿（`verify` 23s + `deploy` 22s），VPS 已自动同步至 `v0.3.1`（`1b67cc5`）且 `/api/health` 返回 `200 OK` 与 `{"ok":true,"configured":true}`；全仓零真实 IP/零密钥核验通过。

### 3.15 CE-025 巡航/浏览态相机同帧锁中跟随与 v0.3.2 自动部署上线（2027-01-01，`2db95e6`）

- **背景**：独立核查跨端台账 `CE-025` 确认，Web 端在合入 `CE-019` 蓝点补间后，`AMapView` 与 `BaiduMapView` 的背景地图相机仍沿用 `max(20 m, accuracyM * 0.8)` 死区与 SDK 异步 `setCenter(..., false)` / `panTo` 追向原始点，导致行驶中车标先平滑偏离中心 `10–20 m` 后背景路网突然回拉且存在相位错位；同时原 `zoomstart` 一并触发永久脱离且未对程序化回中动画让权。
- **实际改动**：
  1. **纯显示层相机跟随状态机（`client/src/ui/components/browseMapCameraFollower.ts`）**：新增 `BrowseMapCameraFollower`，行驶中（`speedMps >= 1.0`）或良好定位（`accuracyM <= 25 m`）零死区锁中跟随，仅静止且 `accuracyM > 25 m` 保留室内防抖；死区退出、`follow false→true`（含 `isCachedSeed` 切换）、双指缩放结束或程序化回中结束残余偏移走 `420 ms` 三次缓出相对偏移衰减（`markerPos + offset * (1 - t)^3`），超 `200 m` 瞬移、`!visible`、`document.hidden` 或 `prefers-reduced-motion` 直接归位停帧；明确区分 `dragstart` 永久脱离、`zoomstart`/`zoomend` 缩放暂停保新层级与程序化回中/收起动画让权；
  2. **双地图引擎同帧接入与只读透传（`AMapView.tsx`、`BaiduMapView.tsx`、`MapTransitionLayer.tsx`）**：两套引擎合并至单一 `requestAnimationFrame` 帧循环，同帧更新 `marker.setPosition` 与无动画 `map.setCenter(..., true)` / `map.setCenter(pt)`，隐藏/切后台/减弱动态/静止收敛后 rAF 停止；`MapTransitionLayer` 仅向下透传只读 `isMoving`，不改展开/收起 CSS、安全区、缩放策略、`CE-011` 与 `BrowseCarMarkerSmoother`，插值坐标严禁回流业务数据；核查确认 `MapBackdrop.tsx` 为纯静态几何底纹无需改动；
  3. **版本升级、单测与台账同步（`client/package*.json`、`server/package*.json`、`SettingsScreen.tsx`、`mapAndNav.test.ts`、`CROSS_END_REGISTRY.md`）**：版本号统一升至 `0.3.2`，新增 4 组 `CE-025` 单测，更新跨端台账 Web 列。
- **验证状态**：
  - **【代码确认】**：`client/` 与 `server/` `typecheck` + `build` 零错误，全量零密钥/零真实域名或 IP/零个人路径/目录隔离核验通过；
  - **【单测确认】**：`client/` **71/71** + `server/` **14/14**，合计 **85/85 全绿**；
  - **【公网部署与 CI 实跑确认】**：GitHub Actions Run #3（`2db95e6`）实跑全绿（`verify` 23s + `deploy` 26s），VPS 自动拉取并构建 `v0.3.2`（`velora-web-client@0.3.2` / `velora-web-server@0.3.2`），重启 `velora-web` 后 `/api/health` 返回 `{"ok":true,"configured":true}`；
  - **【未验证】**：`CE-025` 桌面浏览器联调、全部 iPhone Safari / 主屏幕 PWA 真机项及实车道路表现均严格维持【未验证】。

### 3.16 CE-025 浏览态相机跟随红队补丁加固与 v0.3.3 发版（2027-01-03，`5ce847e`）

- **背景**：针对跨端红队审查与源码/官方 SDK 文档独立复核确认的 4 项 `CE-025` 细节缺陷，在 `v0.3.2` 基线上做最小补丁加固（严守纯显示层与零业务回流红线）。
- **实际改动**：
  1. **平滑显示目标回中与收起恢复（`AMapView.tsx`、`BaiduMapView.tsx`）**：新增 `resolveDisplayTarget`，在 `markerRef.current && markerSmootherRef.current.hasPosition()` 时优先取 `markerSmootherRef.current.sample(now).position`，无已初始化平滑坐标时再回退 `wgs84ToGcj02` / `wgs84ToBd09`，消除补间中途回中先飞终点再回拉的反向收敛；
  2. **后台回前台与前台 `> 7.5 s` 断流硬跳对齐（`browseCarMarkerSmoother.ts`、`browseMapCameraFollower.ts`、`AMapView.tsx`、`BaiduMapView.tsx`）**：`BrowseCarMarkerSmoother` 新增 `hasPosition()` 与 `didLastPushHardJump()`（首帧/`reducedMotion`/`!visible`/`>200m`/`gap<=0 || gap>5s` 标为硬跳，`<0.8m` 微抖严格标 `false` 不击穿静止粗定位死区）；`BrowseMapCameraFollower.onPositionLost()` 清理 `lastAppliedCenter` 并置 `pendingHardSnap = true`，`evaluate()` 支持 `markerHardJumped` 同帧 `commitCenter` 硬跳，同时完整保留 `<=5s` 粗定位转精定位 `420ms` 平滑收敛；
  3. **`zooming` 清理与超时兜底（`browseMapCameraFollower.ts`）**：`snapToTarget`、`onPositionLost`、`onUserDragStart` 复位 `zooming`（保留 `userModifiedZoom` 供收起恢复默认缩放），新增 `CAMERA_FOLLOW_ZOOM_TIMEOUT_MS = 10_000` 防异常漏发 `zoomend` 永久锁死跟车；
  4. **双引擎官方文档对齐无动画与时长（`AMapView.tsx`、`BaiduMapView.tsx`）**：AMap 2.0 `setZoomAndCenter` 非立即态显式传 `duration = 400 ms` 严格落在 `460 ms` 让权窗内；BMapGL 全部逐帧/归位 `setCenter` 补齐 `{ noAnimation: true }`，`immediate === true` 改用 `setCenter(..., { noAnimation: true })` + `setZoom(..., { noAnimation: true })`；
  5. **版本、回归单测与台账同步**：版本号同步升至 `0.3.3`，`mapAndNav.test.ts` 新增 3 组回归单测，同步更新 `docs/` 与 `CROSS_END_REGISTRY.md` CE-025 Web 列。
- **验证状态**：
  - **【代码确认】**：`client/` 与 `server/` `typecheck` + `build` 零错误，全量零密钥/零真实域名或 IP/零个人路径核验通过；
  - **【单测确认】**：`client/` **74/74** + `server/` **14/14**，合计 **88/88 全绿**；
  - **【公网部署与健康检查确认】**：GitHub Actions Run #4（`5ce847e`）实跑全绿（`verify` 23s + `deploy` 24s），VPS 自动拉取并构建 `v0.3.3`（`velora-web-client@0.3.3` / `velora-web-server@0.3.3`），重启 `velora-web` 后 `/api/health` 返回 `{"ok":true,"configured":true}`（此项仅代表服务端部署与健康检查通过，不等同于浏览器/真机/实车验证）；
  - **【未验证】**：本轮 `v0.3.3` 改动在桌面浏览器、Android/iPhone Safari 与主屏幕 PWA 真机及实车道路上的动态表现均严格维持【未验证】。
