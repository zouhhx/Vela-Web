import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createVeloraServer } from './server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const defaultServerAk = process.env.BAIDU_SERVER_AK || '';
const browserMapAk = process.env.BAIDU_BROWSER_AK || '';
const amapJsKey = process.env.AMAP_JS_KEY || '';
const amapSecurityJsCode = process.env.AMAP_SECURITY_JS_CODE || '';
const enableReservedProxies = process.env.ENABLE_RESERVED_PROXIES === 'true';
const staticDir = process.env.STATIC_DIR
  ? path.resolve(process.env.STATIC_DIR)
  : path.resolve(__dirname, '..', '..', 'client', 'dist');

const { server } = createVeloraServer({
  defaultServerAk,
  browserMapAk,
  amapJsKey,
  amapSecurityJsCode,
  staticDir,
  enableReservedProxies,
});

server.listen(port, host, () => {
  console.log(
    `[velora-web-server] listening on http://${host}:${port} (defaultServerAkConfigured=${defaultServerAk.trim().length > 0}, amapConfigured=${amapJsKey.trim().length > 0 && amapSecurityJsCode.trim().length > 0}, browserMapAkConfigured=${browserMapAk.trim().length > 0}, reservedProxiesEnabled=${enableReservedProxies})`,
  );
});
