# BUG_TRACKER.md — Velora Web 平台硬边界、已知局限与待验证项

> 基线：**v0.3.3 / CE-025 浏览态相机跟随红队补丁加固基线（2027-01-03）**；对标 Android：**v3.1.1 主基线 + v3.2.11 巡航策略/车道/车标与相机平滑**。
> 状态：⛔ 平台/服务硬边界（不可按 Bug 处理）；ℹ️ 已知局限；⬜ 尚未实现；🟡 待真机/实车验证；✅ 已确认（必注明证据等级）。

---

## 1. 平台与外部服务硬边界（⛔ / ℹ️）

| 项 | 状态 | 事实与边界说明 |
|---|---|---|
| **WEB-B01 iOS Safari 强制 HTTPS + 域名** | ⛔ 平台硬边界 | 无 HTTPS 加密域名时，iOS Safari 禁用 `Geolocation`、`DeviceMotionEvent`、`WakeLock` 与 PWA 安装；纯公网 IP + HTTP 不可行。 |
| **WEB-B02 iOS 无法后台持续定位与运行** | ⛔ 平台硬边界 | 锁屏、切到其他 App 或来电后，iOS 会挂起定位回调、WS 与定时器；仅能保证前台运行并在 `visibilitychange` 切回前台时重连与清空过期道路快照。 |
| **WEB-B03 浏览器 CORS 禁止直连百度服务端接口** | ⛔ 平台硬边界 | 百度 HTTP 巡航与红绿灯接口不返回浏览器 CORS 允许头，前端必须通过同域 `server/` 代理转发。 |
| **WEB-B04 音频与加速度计需用户点击手势触发** | ⛔ 平台硬边界 | iOS Safari 禁止未交互页面的自动播放（`AudioContext`）与自动采集传感器（`DeviceMotionEvent.requestPermission()`），需借用户点击静默解锁或按开关授权。 |
| **WEB-B05 无 Web 端实时导航 SDK** | ⛔ 外部边界 | 百度不提供 Web 端 Turn-by-Turn 导航引导 SDK；当前及后续均不手搓网页实时导航，如需导航走大地图顶栏「去导航」外跳原生地图 App。 |
| **WEB-B06 超视距与红绿灯试用已过期** | ⛔ 外部服务状态 | 截至 2026-12-10，当前账号的超视距 WS 与红绿灯服务已过期，无法获取真实道路限速与实时红绿灯（仅模拟模式可见）；服务端默认通过 `ENABLE_RESERVED_PROXIES=false` 关闭 `/ws/horizon` 与 `/api/lamp/*` 公网暴露，待更换有效 AK 并补齐前端连接层后再开启。 |
| **WEB-B07 HTTP 巡航无道路限速字段** | ℹ️ 接口事实（已实测） | 2026-12-10 实测 2 次回包证实 `api_cruise/v1/detection` 不含任何道路级限速字段；按「限速对象三分」与「提示/警示分离」原则，纯 HTTP 下道路限速牌隐藏，电子眼自身限速仍可驱动胶囊与超速标红/红光。 |
| **WEB-B08 超视距商业车道通道未开通（HTTP 巡航车道已接入）** | ℹ️ 边界纠偏（2026-12-23） | 商业收费受限的仅是超视距 WS `lane_arrow`；2026-12-23 百度端真车实测已证实免费 HTTP `/api_cruise/v1/detection|refresh` 在 `steps[].guidance.visual_instructions[].lane_info[]` 持续下发沿途多路口车道数据（顶层 `route.lane_info` 恒空）。Web 端已接入 `CruiseLaneTracker` + `LaneGuide`，实车表现【未验证】。 |
| **WEB-B09 Geolocation 缺少卫星数与来源类型** | ℹ️ 平台局限 | 浏览器 `GeolocationCoordinates` 不暴露卫星颗数与 `GPS/NETWORK` 源，低速或静止时 `speed`/`heading` 常为 `null`，无法像 Android 一样按卫星数做硬过滤。 |
| **WEB-B10 Web Audio 无法精细申请 `MAY_DUCK`** | ℹ️ 平台局限 | iOS Safari 播放零百离线 WAV 时可能暂停车机蓝牙/CarPlay 音乐而非像原生那样压低音量，属浏览器能力上限。 |
| **WEB-B11 浏览器沙箱禁止读取手机已装 App 列表** | ⛔ 平台硬边界 | 无论 iOS Safari 还是 Android Chrome，网页均无权限枚举已安装导航软件；「去导航」在 iOS 提供 Apple 地图 / 高德 / 百度入口，在 Android 优先通过 `geo:` 由系统弹出已装导航选择器。 |
| **WEB-B12 BMapGL 与 Android 原生 SDK 底图渲染引擎差异** | ℹ️ SDK 差异 | Android 原生百度 SDK 使用本地原生瓦片与内置 `theme 1/21`（灰白水印）；Web 端 `BMapGL` 由 WebGL 服务端瓦片渲染且无原生主题号，只能通过自定义 `styleJson` 贴近浅/深色配色，POI 图标样式、文字排版、LOD 显隐阈值与底部百度 Logo 水印样式无法做到 100% 像素等同。 |
| **WEB-B13 WebGL 地图离手惯性滑行与离手动画受浏览器 / LTPO 高刷策略限制** | ⛔ 平台硬边界 | Android Chrome 真机实测确认：贴屏拖动触发系统 Touch Boost 可达 120Hz，但离手后高德 WebGL 内部 JS `rAF` 惯性滑行会降回 ~60Hz；即使将展开/收起过渡改为纯 CSS 合成线程 `transition`，离手帧率也仅略有改善（受 Android LTPO / 机型 ROM 对浏览器离手刷新率调度限制；iOS Safari 默认亦对 JS `rAF` 限 60fps）。 |

---

## 2. 待真机与待真实道路验证清单（🟡）

> **原则：iPhone Safari 真机项与实车道路项均严格区分证据等级；桌面模拟通过或 Android Chrome 初验通过 ≠ iPhone Safari 真机或实车已验证。**

### 2.1 iPhone Safari / PWA 真机模拟验收（公网 HTTPS 已上线、桌面模拟已通，待 iPhone 真机验收）

| 项 | 状态 | 待验证内容 |
|---|---|---|
| **WEB-V01 巡航仪表排版与动画流畅度** | 🟡 待真机验证（桌面模拟与安全区/CE-013 几何单测已通） | iPhone Safari 与主屏幕 PWA 下 160 km/h 表盘弹簧跟手度、动态限速牌无裁切、巡航 `LaneGuide` 清晰度与 CE-013 底部三档自适应（常规单/双非均速组件进 `SPACIOUS`、四项极限并发防重叠）、CE-011 隐藏态停帧/恢复无闪烁、区间测速 `>500m`/`≤500m` 文案切换、深浅色切换 |
| **WEB-V02 全屏四边红光闪烁与触摸穿透** | 🟡 待真机验证（桌面模拟已通） | `SevereEdgeGlow` 在 Safari 与 PWA 全屏下呼吸流畅、`pointer-events: none` 不阻挡任何按钮与手势、非超速时 0 CPU/GPU |
| **WEB-V03 零百加速模拟流程与 5 音色离线试听** | 🟡 待真机验证（桌面模拟与静止 `speed===null` 单测已通） | 进页即自动待命（含 iOS 静止 `speed === null` 适配）、点击「零百加速」同步预解锁 `AudioContext` 后不二次点击也能正常播报 60/100 离线 WAV（默认冰糖）、历史展开与单删二次确认、断网后 PWA 离线可用 |
| **WEB-V04 Screen Wake Lock 常亮与切后台恢复** | 🟡 待真机验证 | iPhone（iOS 16.4+）常亮生效、锁屏或切微信后返回前台自动续锁、拒绝缓发旧点（`ageMs` 双时钟）并清理陈旧道路快照与地图蓝点 |
| **WEB-V05 加速度计辅助权限弹窗** | 🟡 待真机验证 | iPhone 开启/拒绝 `DeviceMotionEvent.requestPermission()` 时的状态联动与降级无报错 |
| **WEB-V06 切页转场与小地图/展开大地图及「去导航」** | 🟡 Android Chrome 历史版本已初验，桌面新联调与 iPhone Safari【未验证】 | Android Chrome 真机（早期版本）已确认：高德 2.0 高分屏清晰度达标、统一相机高度比例尺一致、首次展开零空白、贴屏拖动 120Hz、离手帧率受 `WEB-B13` 限制；`/api/config` 加载态零底纹闪烁与 SDK 失败自动回退（`9de1dbf`）、`CE-019` 蓝点补间（`afb1e74`）、`CE-025` 巡航/浏览态同帧相机锁中与红队补丁加固（`v0.3.2` `2db95e6` + `v0.3.3` `5ce847e`，单测确认，桌面浏览器、iPhone/PWA 真机与实车均【未验证】）及 iPhone Safari 安全区/羽化/「去导航」外跳待真机验证 |

### 2.2 真实道路 / 实车路测（P0，当前无车【未验证】）

| 项 | 状态 | 待验证内容 |
|---|---|---|
| **WEB-R01 iPhone Safari 实车 GPS 定位质量与车速流畅度** | 🟡【未验证】 | 真实行车中 `watchPosition` 更新频率（是否稳定 ~1 Hz）、`accuracy` 阈值标定、`speed`/`heading` 在起步/低速/高架/隧道的表现与 2.5s 防闪断 hold |
| **WEB-R02 纯 HTTP 巡航真实测速电子眼、区间测速与巡航车道** | 🟡【未验证】 | 实车经过固定测速（`type=1`）、区间测速（`type=5/9`）及多车道信号灯路口：确认 `camera_list` 携带真实 `speed_limit`、`53` 非测速过滤、`PassedCameraTracker` 过点淘汰、电子眼自身限速驱动标红与全屏红光闪烁；确认 `steps[].guidance.visual_instructions[].lane_info[]` 左右顺序、`CruiseLaneTracker` 1Hz 推进/过线与转弯即时消除/同路抗闪断及转弯提前刷新 |
| **WEB-R03 零百加速实车精度与终点容差** | 🟡【未验证】 | iPhone Safari 1 Hz GPS 0–100 成绩表现、听到「一百」松油门/电车动能回收与 `12 km/h` 终点容差匹配、实车振动下加速度计误触率 |
| **WEB-R04 车载蓝牙 / CarPlay 播放零百离线语音** | 🟡【未验证】 | 蓝牙闲置唤醒是否吞字、播放 WAV 时对车机音乐的影响（暂停还是混音） |
| **WEB-R05 长时公网 HTTPS 运行与发热耗电** | 🟡【未验证】 | 连续行车 30–60 分钟 iPhone 发热、掉电、Safari 内存回收与 Wake Lock 稳定性 |
