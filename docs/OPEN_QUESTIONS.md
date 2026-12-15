# OPEN_QUESTIONS.md — Velora Web 未决与待观察事项

> 基线：**v0.2.0 / M4 收尾基线（2026-12-15）**。
> 本文只记录当前尚未最终拍板或需后续实测/排期决定的事项；已确定决策见 `DECISIONS_AND_BOUNDARIES.md`，平台硬边界见 `BUG_TRACKER.md`。

---

## 1. 当前未决 / 待观察事项

| 编号 | 事项 | 状态 | 要点与关闭条件 |
|---|---|---|---|
| **WQ-01** | HTTP 巡航 `type=1/5/9` 测速/区间电子眼是否稳定携带 `speed_limit` | 🟡 待实测 | 2026-12-10 两次无车请求均命中城市普通道路非测速眼（`type=2/3/10`），未直接目击测速眼样本；按百度文档与历史解析逻辑测速眼携带 `speed_limit`。关闭条件：后续有车路测或用户同意再对已知测速高架发 1 次定向请求确认。 |
| **WQ-02** | iOS Safari `Geolocation` 的 `GOOD` 精度门槛标定 | 🟡 待实测 | Web 无卫星数与来源字段，初步计划以 `accuracy <= 25m`（速度展示另要求 `speed != null && isFinite && >= 0`）作为 `GOOD` 门槛；高架/城市峡谷是否过严或过松需实车校准。关闭条件：实车日志校准后定稿。 |
| **WQ-03** | iOS Safari 未解锁 `AudioContext` 时的极简交互表现 | 🟡 代码已落地，待真机确认 | 已在 M3 `accelVoice.ts` 实现借用户首次点击/触摸静默解锁且不弹提示框；待在 iPhone Safari 真机直达零百页验证是否需要补充极简状态处理。 |
| **WQ-04** | 服务器部署方式偏好（Caddy + Node 直接运行 vs Docker Compose） | ✅ 已拍板并公网实机上线 | 用户确认：**仅提供 Caddy + Node.js systemd 直接运行模板**（最轻量，不写 Docker Compose）；已在 `deploy/` 落地 `Caddyfile.example`、`velora-web.service.example` 与 `DEPLOY.md`，已在真实公网 Ubuntu VPS 验证上线，并同步至独立 `Velora-Web` 仓 `/opt/velora-web` 部署流。 |
| **WQ-05** | 小地图预览 + 展开大地图 + 一键拉起原生 App 导航 | 🟡 Android Chrome 初验达标，iPhone 真机【未验证】 | 2026-12-11 已落地高德 JS API 2.0（同域 `/_AMapService/*` 代理，保留百度 `BMapGL` 回退）+ 纯 CSS 合成展开过渡 + 顶栏「去导航」原生外跳；Android Chrome 真机已确认高德清晰度达标、比例尺一致且首次展开零空白。关闭条件：有 iOS 设备后完成 iPhone Safari `WEB-V06` 验收。 |
| **WQ-06** | 若未来续费或更换新百度服务端 AK 后的前端通道接入与真机联调 | 🟡 服务端与领域层已预留 | `server/`（`/ws/horizon`、`/api/lamp/*`）与领域层纯解析/合并均已落地并通过单测；前端当前保持纯 HTTP 巡航（设置页如实标「预留（未启用）」），换新有效 AK 后再补前端 WS/Lamp 客户端并真机联调。 |
| **WQ-07** | Android 与 Web 两端跨端文档互链与目录边界 | ✅ 已拍板（2026-12-15 同步） | 工作区重组后根目录已新增全局 `README.md` 统筹 `Velora-Baidu`、`Velora-AMap`、`Velora-Web` 三端总览；Web 端工作边界严格收敛在 `Velora-Web/` 内，不触碰根目录 `README.md` 与两个 Android 目录，`Velora-Baidu/project-docs/` 的进一步互链待未来 iPhone 真机验收完成后再评估。 |
