# HANDOFF.md — Vela Web 开发交接基线（v0.3.3）

> 阶段：**v0.3.3（CE-025 浏览态相机跟随红队补丁加固：平滑显示目标回中/收起、断流与回前台同帧硬跳、zooming 清理与超时兜底、AMap `duration=400ms` 与 BMapGL `noAnimation` 对齐；单测确认，桌面浏览器/真机/实车均【未验证】）**；对标 Android 基线：**v3.1.1 主基线 + v3.2.11 巡航策略/车道/车标与相机平滑**。
> 目录边界：Web 端文档与代码全部位于 `<工作区>/Velora-Web/`（含独立 `.gitignore`）；**严禁改动任何 Android 目录结构与文件**（`Velora-Baidu/`、`Velora-AMap/`）。
> 原则：**未实车验证一律如实标【未验证】；界面严格极简少字；只改用户确认的范围，范围外问题汇报由用户决策。**

---

## 1. 一句话现状

Web 端（面向 iPhone Safari / 主屏幕 PWA，兼顾 Android 浏览器）已完成 **M0–M4 全部代码、部署模板（Caddy + Node.js systemd）、公网 HTTPS 正式上线、Android Chrome 实测打磨、红队审计加固（`9de1dbf`）、首屏冷启动并行提速（`a10c1bc`）、Vela 更名与新图标（`4b0b308`）、巡航态车道展示 + CE-011 隐藏态门控 + CE-013 底部三档分档重构（`ecf97e3`）、CE-019/CE-023/CE-024 加固（`afb1e74`）以及 CE-025 巡航/浏览态同帧相机锁中跟随与红队加固（`2db95e6` → `5ce847e`）**：包含极简巡航仪表（区间测速 `>500m` 显示「区间测速」、`≤500m` 切「区间测速结束」）、基于百度免费 HTTP 巡航 `steps[].guidance.visual_instructions[].lane_info[]` 的巡航态车道展示（对齐 Android v3.2.6：顺向路由校验 + `CruiseLaneTracker` 1Hz 推进/过线与转弯消除/同路抗闪断 + 转弯提前刷新 + 12 点裁点 + CE-004/CE-013 矢量 `LaneGuide`）、纯 GPU `SevereEdgeGlow` 红光、高德 JS API 2.0 高分屏底图（同域 `/_AMapService/*` 严格路径白名单 + 防 SSRF 代理注入 `jscode`，保留百度 `BMapGL` 与几何 `MapBackdrop` 逐级回退；蓝点 `BrowseCarMarkerSmoother` 与相机 `BrowseMapCameraFollower` 同 rAF 帧无动画锁中平滑）、统一相机高度（`16.2`）零空白全屏纯 CSS 合成线程展开大地图 + 「去导航」原生外跳、零百加速（支持 iOS 静止 `speed === null` 待命、App 根部 `AudioContext` 预解锁、5 套离线 WAV 默认「冰糖」）、完整设置与密钥页、隐藏 7 连点模拟模式、PWA 封装及服务端公网防刷限流（`ENABLE_RESERVED_PROXIES=false` 默认关闭未启用端点）。`server/`（14/14）与 `client/`（74/74）合计 **88 项单测全绿**；**本轮 CE-025 桌面浏览器联调、全部 iPhone Safari / 主屏幕 PWA 真机项与实车道路验证项（`WEB-R01`~`WEB-R05`）均严格维持【未验证】**。

---

## 2. 当前事实快照

| 项 | 值 |
|---|---|
| 所属仓库 / 分支 | 独立 Git 仓库 `Vela-Web`（本地目录 `<工作区>/Velora-Web/`，`main` 分支，远端 `origin` = `https://github.com/zouhhx/Vela-Web.git`；已完成 `9de1dbf` 安全/Safari 加固、`a10c1bc` 首屏并行提速、`4b0b308` Vela 品牌/新图标、`ecf97e3` 巡航车道与 CE-011/CE-013、`afb1e74` CE-019/CE-023/CE-024、`1b67cc5` GitHub Actions 自动部署闭环、`2db95e6` v0.3.2 CE-025 相机锁中跟随及 `5ce847e` v0.3.3 CE-025 红队补丁加固）；与 `Velora-Baidu/`、`Velora-AMap/` 平级隔离 |
| Web 根目录 | `<工作区>/Velora-Web/`（已含 `.github/`、`docs/`、`deploy/`、`server/`、`client/`、`.gitignore`） |
| 当前功能范围 | 巡航限速仪表 + 巡航态车道展示（HTTP `visual_instructions[].lane_info[]` + `CruiseLaneTracker` + `LaneGuide`）+ 右上角羽化小地图/纯 CSS 合成展开大地图（高德 JS API 2.0 优先、百度 `BMapGL` 与几何 `MapBackdrop` 失败自动回退 + 「去导航」一键拉起系统/高德/百度/Apple 地图）+ 零百加速（含 iOS 静止 `speed===null` 待命、5 套预制离线 WAV 默认冰糖）+ 极简设置与密钥页 + 隐藏 7 连点模拟模式 + PWA 封装；**不含内置网页实时导航、不含超速提示音** |
| 联网通道现状（已确认） | 服务端已落地 `/api/health`、`/api/config`（下发高德 Web Key / 可选百度浏览器 AK，绝不暴露服务端 AK 或安全密钥）、`/_AMapService/*`（严格路径白名单 + 防 SSRF + 服务端注入 `jscode`）、`/api/cruise/detection|refresh`（参数校验 + 同源防护 + 按 IP 限流；免费下发 `camera_list` 与 `steps[].guidance.visual_instructions[].lane_info[]`）及默认关闭的预留 `/api/lamp/*`、`/ws/horizon`（`ENABLE_RESERVED_PROXIES=false`）；前端巡航仅启用纯 HTTP 巡航（12s 客户端超时），底图优先走高德 JS API 2.0 |
| 关键优化已落地 | ① Canvas/弹簧动画按需启停 rAF，且大地图展开稳态或子页覆盖隐藏时自动停主页 `SpeedGauge`/`LimitSign`/`IntervalAvgCircle` rAF 与两处 `TrafficLightCapsule` 250ms ticker/黄闪动画（CE-011）；② 巡航车道 1Hz 本地推进、去 500m 门控 + 150s 陈旧缓存过期 + 缺失 `approachBearingDeg` 回退 `cachedRoadBearingDeg` 偏航消除 + 90s 同路空回包抗闪断（CE-023）、顺向路由校验、配额收敛（60s 常规 / 120s `detection` / 30s+800m 高速 / 15s+80m+50° 转弯 / 90s 静止重试，CE-024）与 12 点裁点，以及 CE-013 底部三档防误压分档与 CE-004 `FORK_BOTH` 1.28:1 宽画布；③ 巡航/浏览态蓝点纯显示层线性补间 `BrowseCarMarkerSmoother`（CE-019）与相机跟随状态机 `BrowseMapCameraFollower`（CE-025）共用同一 rAF 帧循环无动画锁中（AMap `setCenter(..., true)` / BMapGL `setCenter(..., { noAnimation: true })`，行驶或 `accuracyM<=25m` 零死区、静止粗定位防抖、`420ms` 三次缓出相对偏移收敛、回中/收起优先取平滑车标显示坐标、`onPositionLost` 与 `>7.5s` 断流硬跳同步不慢扫、拖图脱离/缩放暂停保新层级与 10s 超时/隐藏/失锁清理、AMap `duration=400ms` 与 BMapGL `immediate` 无动画对齐，绝不回流数据层）；④ `SevereEdgeGlow` 纯 GPU `opacity` 呼吸；⑤ 地图静态双羽化层 + 纯 CSS 合成线程 `transition` + `/api/config` 内联直出与 SDK 失败自动回退；⑥ 稳定 key GPU 推入/弹出切页堆栈；⑦ `SpeedGauge` 横杠→车速平滑过渡与竖屏安全区防重叠几何；⑧ 双路并行定位（`≤120s` 缓存种子仅出图 + 高精度 `watchPosition`）、真坐标一次性建图、路况图层懒加载与 `/v4/map/` 样式缓存；⑨ 根部 `AudioContext` 预解锁与 iOS 静止 `speed===null` 零百待命；⑩ 服务端 SSRF/限流/预留端点收敛 |
| 验证状态 | 【代码确认】`server/` 与 `client/` `typecheck` + `build` 零错误，版本号已升级至 `0.3.3`，全量零密钥/零 IP/零个人路径/目录隔离核验通过；【单测确认】**88/88 全绿**（server 14 + client 74）；【公网部署与健康检查确认】GitHub Actions Run #4（`5ce847e`，`verify` 23s + `deploy` 24s）实跑全绿，Linux VPS + systemd + Caddy 自动 HTTPS 已自动部署至 `v0.3.3`（`5ce847e`）且 `/api/health` 返回 `200 OK` 与 `{"ok":true,"configured":true}`（不等同于浏览器/真机/实车验证）；【Android Chrome 真机实测确认（历史版本）】高德 2.0 清晰度/颜值达标、小地图与大地图比例尺一致、首次展开零空白、贴屏拖动 120Hz、离手帧率受 Android LTPO/ROM 策略限制（`WEB-B13`）；【未验证】CE-025（v0.3.2/v0.3.3 桌面浏览器、iPhone/PWA 真机与实车均未验证）、CE-019/CE-023/CE-024、巡航车道/CE-011/CE-013、a10c1bc 冷启动提速、4b0b308 新图标、全部 iPhone Safari/PWA 真机项（`WEB-V01`~`WEB-V06`）与实车路测（`WEB-R01`~`WEB-R05`）均未验证 |

---

## 3. 后续待办（待具备条件时启动）

1. **已坚守约束（2026-12-15 同步）**：
   - **WQ-04 部署模板**：仅维护 **Caddy + Node.js systemd 直接运行模板**（不含 Docker Compose），已在真实公网 Ubuntu VPS 验证上线，后续走独立 `Velora-Web` 远端仓与 `/opt/velora-web` 路径；
   - **WQ-07 跨端文档边界**：工作区根目录已新增全局 `README.md` 统筹三端总览；Web 端工作边界严格收敛在 `Velora-Web/` 内，不触碰根目录 `README.md`、`Velora-Baidu/` 与 `Velora-AMap/`，与 `Velora-Baidu/project-docs/` 的进一步互链待未来拿到 iPhone 真机验收完成后再评估。
2. **后续节点**：
   - **有 iOS 设备后**：在 iPhone Safari / 主屏幕 PWA 完成 `BUG_TRACKER.md` §2.1 真机模拟验收（`WEB-V01`~`WEB-V06`）；
   - **有车后**：在真实道路完成 `BUG_TRACKER.md` §2.2 实车验收（`WEB-R01`~`WEB-R05`），此前所有实车项一律维持【未验证】。

---

## 4. 关键技术边界与禁止事项

- **不要**改动 `Velora-Baidu/`、`Velora-AMap/` 或工作区根目录 `README.md`（Web 端严格收敛在 `Velora-Web/` 内）。
- **不要**在 Git 源码或文档中写入任何真实 AK、高德安全密钥、MiMo Key、密码、真实服务器 IP/域名或个人绝对路径。
- **不要**让浏览器前端直接 `fetch` 百度服务端接口（必须走同域 `server/` 代理）。
- **不要**发明 Android 端不存在的功能，不要在界面堆砌说明小字、新手引导弹窗或冗长提示文案。
- **不要**加回「超速提示音」开关或蜂鸣提示音（Web 端声音仅保留零百离线 WAV 语音）。
- **不要**让道路限速参与超速标红/闪烁判定（警示唯一依据活跃电子眼/区间自身限速，绝不回退道路限速）。
- **不要**把单测通过或桌面浏览器模拟验收写成「已真机验证」或「已实车验证」。

---

## 5. 交接阅读顺序

1. `HANDOFF.md`（本文，当前快照与后续节点）→ 2. `IMPLEMENTATION_STATUS.md`（M0–M4 逐批次实际改动与证据等级）→ 3. `ARCHITECTURE.md`（实际目录、缓存策略、通道现状与映射）→ 4. `DECISIONS_AND_BOUNDARIES.md` & `PRODUCT_REQUIREMENTS.md`（红线与功能边界）→ 5. `BUG_TRACKER.md` & `OPEN_QUESTIONS.md`（待真机/实车验证项与待决项）。
