# DECISIONS_AND_BOUNDARIES.md — Velora Web 已定决策与硬边界

> 基线：**v0.2.0 / 巡航车道与 CE-011/CE-013 基线（对标 Android v3.1.1 主基线 + v3.2.6 巡航车道/布局）**；最后更新：**2026-12-23**。
> 本文记录所有已拍板的产品/技术决策、实测事实与平台硬边界，后续开发不得违背。

---

## 1. 产品与范围决策

### 1.1 核心功能范围（含小地图/展开大地图与原生外跳，彻底舍弃内置网页导航）
- 当前范围聚焦：**巡航限速仪表 + 右上角羽化小地图/纯 CSS 展开大地图（高德 JS API 2.0 优先、百度 `BMapGL` 回退、无 Key 降级 `MapBackdrop`）+ 「去导航」原生外跳 + 零百加速（含离线语音）+ 极简设置 + 隐藏模拟模式**。
- **舍弃内置 Turn-by-Turn 网页导航与网页地点搜索**：百度无 Web 实时导航 SDK，且 iOS Safari 不支持后台定位与锁屏语音播报；导航诉求统一通过大地图顶栏「去导航」一键拉起系统 / Apple / 高德 / 百度原生导航 App。
- *演进注记*：M0 初期曾暂定不含地图的纯仪表方案 A；M4 迭代按 Android v3.1.1 视觉基准补齐了右上角羽化小地图与全屏展开大地图（优先高德 JS API 2.0 并由服务端 `/_AMapService/*` 代理注入安全密钥，绝不下发浏览器）。

### 1.2 严格对标 Android 现有行为，不加额外功能
- Web 端所有业务规则、视觉语言、设置项与交互节奏均以 Android v3.1.1 实际代码为准，**禁止擅自发明 Android 没有的功能、额外模式或装饰性卡片**。
- 界面严格保持极简、无说明小字、无冗余提示文案；视觉 Token 以 [`../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md`](../../Velora-Baidu/project-docs/DESIGN_SYSTEM.md) 为唯一真源。

### 1.3 声音策略：仅保留零百离线语音，彻底无超速提示音
- 与 Android v3.1.1 一致：**无超速提示音**，设置页不设「超速提示音」开关；严重超速（`SEVERE`）仅采用视觉警示（表盘/均速圆盘红闪 + 100% 触摸穿透全屏四边红光闪烁）。
- 仅保留零百加速本地预制 5 套 MiMo 离线 WAV 语音（默认「冰糖」），直接复用 Android `app/src/main/res/raw/accel_*.wav` 资产，不发任何在线 TTS 请求，不需要 MiMo API Key。

### 1.4 自用 / 小范围使用定位（无口令门禁）
- 不引入登录体系、访问口令或复杂权限管理，打开公网 HTTPS 域名即像 Android 一样直接使用。
- 默认使用服务器 `.env` 中的 `BAIDU_SERVER_AK`；设置页「数据服务与密钥」仍保留可选本地服务端 AK 覆盖（存本机 `localStorage`，清空则恢复服务器内置），行为与 Android 对齐。

---

## 2. 业务算法与 Android v3.1.1 强制对齐规则

1. **提示与警示彻底划清（核心红线）**：
   - 道路限速（`road.speedLimit`）唯一意义是日常限速提示（主表沿弧 `LimitSign`），**绝不参与**标红、红闪或全屏红光判定。
   - 标红与全屏四边红光闪烁**唯一依据**当前活跃测速电子眼（`cameraSpeedLimit`）或区间测速（`intervalSpeedLimit`）的自身限速值；无有效电子眼/区间，或电子眼/区间本身未下发限速值时，无论车速或道路限速如何，**一律不标红、不闪烁**（绝不回退道路限速）。
2. **限速对象三分**：道路限速、单点电子眼限速、区间限速严格独立展示，未知就隐藏，绝不互相填充。
3. **电子眼与过点淘汰**：
   - 仅 `≤ 800m` 测速类电子眼触发提醒（区间 `INSIDE` 强制保持）；
   - 码值 `53` 为禁行限行，不得归入 `CameraType.SPEED`；
   - `PassedCameraTracker` 30s 刷新窗口内保守双通道过点淘汰，**禁止淘汰区间起终点（`rawType 5/9`）且低速/静止（`< 1.5 m/s`）永不淘汰**；
   - 丢星/恢复或切回前台时必须 `requestPolicy.resetSession()`（保留 `302` 配额退避窗口）。
4. **区间测速**：`IntervalTracker` 推进阶段，`speedCoverage < 70%` 隐藏平均圆盘并抑制均速红光；区间内瞬时超速仅静态红（不触发全屏红光），均速超阈值触发圆盘与全屏红光闪烁；结束后 60s 冷却防重入。
5. **零百加速核心口径**：
   - `t0` 严格保持在纯 GNSS 时钟域（不混用跨时钟域 IMU 时间戳）；
   - 静止 2s、0.5 km/h 线性插值起步、终点确认减速容差 `12 km/h`（0–100 时下一帧 `≥ 88 km/h` 有效）+ 过终点 `25 m/s²` 跳变防护；
   - 进页自动待命，日常低速误触（`< 40 km/h`）静默回退待命、不弹错、不入历史库；
   - 60 / 100 语音严格依据原生 GNSS 速度触发（不用平滑/预测显示速度）。

---

## 3. 百度服务现状与实测证据（2026-12-23 实车事实更新）

| 服务 | 当前权限状态 | 实测/依据 | Web 端影响 |
|---|---|---|---|
| **HTTP 小客车巡航**（`api_cruise/v1/detection` & `refresh`） | ✅ **有效未过期** | 2026-12-10 实发 2 次无车请求确认 `status=0`、`camera_list` 与**无道路限速字段**；2026-12-23 百度端真车全量抓包纠偏并证实：两个接口在 `steps[].guidance.visual_instructions[].lane_info[]` **免费下发沿途多路口准确车道数据**（顶层 `route.lane_info` 恒空；仍无道路限速与红绿灯字段） | **当前唯一可用的真实百度巡航源**：可同时驱动电子眼胶囊、过点淘汰、区间测速、电子眼自身限速警示及**巡航态车道展示**（Web 端实车【未验证】） |
| **超视距 WebSocket**（`wss://api.map.baidu.com/websocket`） | ⛔ **试用已过期** | 用户确认 15 天试用已到期（其 `lane_arrow` 亦属商务收费） | 当前无法获取真实道路限速，主表限速牌自动隐藏（仅模拟模式可见）；后端默认通过 `ENABLE_RESERVED_PROXIES=false` 关闭 `/ws/horizon`，换新 AK 后需补前端连接层并开启该开关 |
| **红绿灯**（`static_lamp_search` / `dynamic_lamp_search`） | ⛔ **试用已过期** | 用户确认已到期（实测仍返回 240 APP 服务被禁用） | 当前无真实红绿灯倒计时（仅模拟模式可见）；后端默认关闭 `/api/lamp/*`，换新 AK 后需补前端连接层并开启 `ENABLE_RESERVED_PROXIES=true` |

---

## 4. iOS Safari / PWA 硬边界（不可按 Bug 处理）

1. **强制 HTTPS + 域名**：无 HTTPS 时 Safari 直接禁用 `navigator.geolocation`、`DeviceMotionEvent`、`WakeLock` 与 Service Worker。
2. **无后台持续运行**：锁屏、切 App 或接电话后，iOS 会挂起定位监听、WebSocket 与定时器；必须依赖 `visibilitychange` 在切回前台时重连并清理陈旧道路快照（避免展示数分钟前的旧电子眼）。
3. **Geolocation 信息受限**：浏览器不暴露卫星数与定位来源（GPS/Wi-Fi/基站），且低速或静止时 `coords.speed` / `coords.heading` 可能为 `null` 或 `NaN`；需按 `accuracy` + `speed` + 时间戳新鲜度审慎分级，精度不足时宁可隐藏也不伪造速度或绑路。
4. **音频与传感器用户手势门槛**：
   - `AudioContext` 必须由用户点击手势解锁后才允许播放离线 WAV；
   - `DeviceMotionEvent.requestPermission()` 仅在用户点击开启加速度计辅助开关时申请，拒绝或不支持时静默关闭该开关。
5. **蓝牙/CarPlay 混音局限**：Web 平台无法申请原生 `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`，iOS Safari 播放 Web Audio 时可能短暂暂停车机音乐而非压低音量，需实车验证。
6. **屏幕常亮**：依赖 `navigator.wakeLock.request('screen')`（iOS 16.4+ 支持），切后台会自动释放，切回前台必须自动重新申请。

---

## 5. 架构、安全与目录边界

1. **为什么自用也必须保留同域薄代理（`server/`）**：
   - 百度服务端接口（`api_cruise/v1/*`、`lamp`）不返回浏览器 CORS 允许头，Safari 前端直接 `fetch` 必然失败；
   - 高德 JS API 2.0 的安全密钥（`AMAP_SECURITY_JS_CODE`）必须由服务端 `/_AMapService/*` 代理注入，绝不能暴露到浏览器；
   - 同域单进程同时托管静态构建产物与代理接口，是运维成本最低、最省事的方案，并避免把密钥硬编码进前端包。
2. **Git 仓库严格零密钥**：
   - `server/.env` 及 `.env.*`（仅保留 `.env.example`）加入 `.gitignore`；
   - 任何文档与源码禁止出现真实 AK、高德安全密钥、密码、服务器真实 IP/域名或个人本机绝对路径。
3. **跨端目录绝对隔离**：
   - Web 端所有源码、依赖、测试、配置与文档均限制在 `<工作区>/Velora-Web/` 内；
   - 严禁改动 `Velora-Baidu/`、`Velora-AMap/` 及工作区根目录 `README.md`。
