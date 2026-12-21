Vela Web 是 Vela 面向 iPhone及不愿意装APP的独立网页版。

- **立项原因**：iOS 原生开发需要 Apple 开发者账号，成本过高；因此先通过公网 HTTPS 部署的 PWA 方案在 iPhone 上使用。
- **核心前提**：
  - 部署在自有**带 HTTPS 的公网服务器**（域名 + 自动 TLS 证书）；
  - 明确接受 iOS Safari 系统限制（无法后台持续定位、音频与加速度计需用户点击授权触发）；
  - 初期定位为**自用 / 小范围使用**（无需登录口令，像 Android 公开包一样打开即用）；
  - 独立位于 `<工作区>/Velora-Web/`，与 Android 端（`Velora-Baidu/`、`Velora-AMap/`）完全平级隔离
