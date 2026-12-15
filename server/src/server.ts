import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

export interface ServerConfig {
  defaultServerAk: string;
  browserMapAk?: string;
  amapJsKey?: string;
  amapSecurityJsCode?: string;
  staticDir: string;
  baiduHttpBaseUrl?: string;
  baiduHorizonWsUrl?: string;
  amapWebApiBaseUrl?: string;
  amapFmapBaseUrl?: string;
  amapRestApiBaseUrl?: string;
  upstreamTimeoutMs?: number;
}

const DEFAULT_BAIDU_HTTP_BASE = 'https://api.map.baidu.com';
const DEFAULT_BAIDU_HORIZON_WS = 'wss://api.map.baidu.com/websocket';
const DEFAULT_AMAP_WEBAPI_BASE = 'https://webapi.amap.com';
const DEFAULT_AMAP_FMAP_BASE = 'https://fmap01.amap.com';
const DEFAULT_AMAP_RESTAPI_BASE = 'https://restapi.amap.com';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 64 * 1024;

const CRUISE_ALLOWED_PARAMS = [
  'origin',
  'gps_direction',
  'speed',
  'point_list',
  'ext_info',
  'coord_type',
  'ret_coordtype',
] as const;

const LAMP_STATIC_ALLOWED_FIELDS = ['point_list', 'coord_type'] as const;
const LAMP_DYNAMIC_ALLOWED_PARAMS = ['links'] as const;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

export function redactSecret(text: string, secret: string): string {
  if (!text) return '';
  let out = text
    .replace(/([?&]ak=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/([?&]jscode=)[^&\s]+/gi, '$1[REDACTED]');
  if (secret && secret.length >= 4) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}

function resolveAk(req: IncomingMessage, defaultAk: string): string {
  const headerVal = req.headers['x-velora-server-ak'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const override = typeof raw === 'string' ? raw.trim() : '';
  return override || defaultAk.trim();
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readBodyText(req: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Request body too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handleCruiseProxy(
  endpoint: 'detection' | 'refresh',
  reqUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
  config: Required<ServerConfig>,
): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { status: 405, message: 'Method not allowed' });
    return;
  }
  const ak = resolveAk(req, config.defaultServerAk);
  if (!ak) {
    sendJson(res, 503, { status: 401, message: 'Server AK not configured' });
    return;
  }
  const upstreamUrl = new URL(`/api_cruise/v1/${endpoint}`, config.baiduHttpBaseUrl);
  for (const key of CRUISE_ALLOWED_PARAMS) {
    const val = reqUrl.searchParams.get(key);
    if (val !== null) upstreamUrl.searchParams.set(key, val);
  }
  upstreamUrl.searchParams.set('ak', ak);

  try {
    const upstreamResp = await fetch(upstreamUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    });
    const text = await upstreamResp.text();
    res.writeHead(upstreamResp.status, {
      'Content-Type': upstreamResp.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(text);
  } catch (err) {
    const message = err instanceof Error ? redactSecret(err.message, ak) : 'Upstream request failed';
    sendJson(res, 502, { status: -1, message });
  }
}

async function handleLampStaticProxy(
  req: IncomingMessage,
  res: ServerResponse,
  config: Required<ServerConfig>,
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { status: 405, message: 'Method not allowed' });
    return;
  }
  const ak = resolveAk(req, config.defaultServerAk);
  if (!ak) {
    sendJson(res, 503, { status: 401, message: 'Server AK not configured' });
    return;
  }
  let rawBody: string;
  try {
    rawBody = await readBodyText(req, MAX_BODY_BYTES);
  } catch {
    sendJson(res, 413, { status: -1, message: 'Request body too large' });
    return;
  }

  const contentType = req.headers['content-type'] || '';
  const form = new URLSearchParams();
  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      for (const field of LAMP_STATIC_ALLOWED_FIELDS) {
        const value = parsed[field];
        if (typeof value === 'string') form.set(field, value);
      }
    } catch {
      sendJson(res, 400, { status: -1, message: 'Invalid JSON body' });
      return;
    }
  } else {
    const incoming = new URLSearchParams(rawBody);
    for (const field of LAMP_STATIC_ALLOWED_FIELDS) {
      const value = incoming.get(field);
      if (value !== null) form.set(field, value);
    }
  }
  if (!form.has('coord_type')) form.set('coord_type', 'wgs84');
  form.set('ak', ak);

  const upstreamUrl = new URL('/api_lamp_service/v1/static_lamp_search', config.baiduHttpBaseUrl);
  try {
    const upstreamResp = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: form.toString(),
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    });
    const text = await upstreamResp.text();
    res.writeHead(upstreamResp.status, {
      'Content-Type': upstreamResp.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(text);
  } catch (err) {
    const message = err instanceof Error ? redactSecret(err.message, ak) : 'Upstream request failed';
    sendJson(res, 502, { status: -1, message });
  }
}

async function handleLampDynamicProxy(
  reqUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
  config: Required<ServerConfig>,
): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { status: 405, message: 'Method not allowed' });
    return;
  }
  const ak = resolveAk(req, config.defaultServerAk);
  if (!ak) {
    sendJson(res, 503, { status: 401, message: 'Server AK not configured' });
    return;
  }
  const upstreamUrl = new URL('/api_lamp_service/v1/dynamic_lamp_search', config.baiduHttpBaseUrl);
  for (const key of LAMP_DYNAMIC_ALLOWED_PARAMS) {
    const val = reqUrl.searchParams.get(key);
    if (val !== null) upstreamUrl.searchParams.set(key, val);
  }
  upstreamUrl.searchParams.set('ak', ak);

  try {
    const upstreamResp = await fetch(upstreamUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    });
    const text = await upstreamResp.text();
    res.writeHead(upstreamResp.status, {
      'Content-Type': upstreamResp.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(text);
  } catch (err) {
    const message = err instanceof Error ? redactSecret(err.message, ak) : 'Upstream request failed';
    sendJson(res, 502, { status: -1, message });
  }
}

async function serveStatic(
  reqUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
  staticDir: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname: string;
  try {
    const rawPath = (req.url || '/').split('?')[0];
    pathname = decodeURIComponent(rawPath);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').includes('..')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const rootResolved = path.resolve(staticDir);
  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let targetPath = path.resolve(rootResolved, relPath);

  if (!targetPath.startsWith(rootResolved + path.sep) && targetPath !== rootResolved) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stat = await fs.stat(targetPath).catch(() => null);
  if (stat?.isDirectory()) {
    targetPath = path.join(targetPath, 'index.html');
    stat = await fs.stat(targetPath).catch(() => null);
  }

  // SPA fallback for client routes without file extensions
  if (!stat?.isFile() && !path.extname(relPath)) {
    const fallback = path.join(rootResolved, 'index.html');
    const fallbackStat = await fs.stat(fallback).catch(() => null);
    if (fallbackStat?.isFile()) {
      targetPath = fallback;
      stat = fallbackStat;
    }
  }

  if (!stat?.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(targetPath).toLowerCase();
  const baseName = path.basename(targetPath).toLowerCase();
  const relNormalized = path.relative(rootResolved, targetPath).replace(/\\/g, '/');
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  let cacheControl: string;
  if (ext === '.html' || baseName === 'sw.js' || ext === '.webmanifest') {
    cacheControl = 'no-cache';
  } else if (relNormalized.startsWith('assets/')) {
    cacheControl = 'public, max-age=31536000, immutable';
  } else {
    cacheControl = 'public, max-age=86400';
  }

  const content = await fs.readFile(targetPath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': content.byteLength,
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(content);
  }
}

function attachHorizonWsProxy(
  server: http.Server,
  config: Required<ServerConfig>,
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws/horizon') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, req);
    });
  });

  wss.on('connection', (clientWs: WebSocket, req: IncomingMessage) => {
    const headerAk = resolveAk(req, config.defaultServerAk);
    const upstreamWs = new WebSocket(config.baiduHorizonWsUrl, {
      handshakeTimeout: config.upstreamTimeoutMs,
    });
    const pendingToUpstream: string[] = [];

    const closeBoth = (code = 1000, reason = '') => {
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        clientWs.close(code, reason);
      }
      if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
        upstreamWs.close(code, reason);
      }
    };

    upstreamWs.on('open', () => {
      while (pendingToUpstream.length > 0 && upstreamWs.readyState === WebSocket.OPEN) {
        const msg = pendingToUpstream.shift();
        if (msg !== undefined) upstreamWs.send(msg);
      }
    });

    upstreamWs.on('message', (data, isBinary) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(isBinary ? data : data.toString());
      }
    });

    upstreamWs.on('close', (code, reason) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(code >= 1000 && code <= 4999 ? code : 1000, reason.toString());
      }
    });

    upstreamWs.on('error', () => {
      closeBoth(1011, 'Upstream error');
    });

    clientWs.on('message', (raw) => {
      const text = raw.toString();
      let outgoing = text;
      try {
        const parsed = JSON.parse(text) as { qt?: string; data?: Record<string, unknown> };
        if (parsed.qt === 'auth' && parsed.data && typeof parsed.data === 'object') {
          const clientAk = typeof parsed.data.ak === 'string' ? parsed.data.ak.trim() : '';
          const effectiveAk = clientAk || headerAk;
          if (!effectiveAk) {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  qt: 'auth',
                  data: { status: 401, message: 'Server AK not configured' },
                }),
              );
            }
            closeBoth(1000, 'AK not configured');
            return;
          }
          parsed.data.ak = effectiveAk;
          outgoing = JSON.stringify(parsed);
        }
      } catch {
        // Non-JSON payload: pass through unchanged
      }

      if (upstreamWs.readyState === WebSocket.OPEN) {
        upstreamWs.send(outgoing);
      } else if (upstreamWs.readyState === WebSocket.CONNECTING && pendingToUpstream.length < 32) {
        pendingToUpstream.push(outgoing);
      }
    });

    clientWs.on('close', () => {
      if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
        upstreamWs.close(1000, 'Client closed');
      }
    });

    clientWs.on('error', () => {
      closeBoth(1011, 'Client error');
    });
  });

  return wss;
}

async function handleAmapServiceProxy(
  reqUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
  config: Required<ServerConfig>,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { status: '0', info: 'Method not allowed' });
    return;
  }
  const jscode = config.amapSecurityJsCode.trim();
  if (!jscode) {
    sendJson(res, 503, { status: '0', info: 'AMap security code not configured' });
    return;
  }

  const subPath = reqUrl.pathname.slice('/_AMapService'.length) || '/';
  let upstreamBase = config.amapRestApiBaseUrl;
  if (subPath.startsWith('/v4/map/styles')) {
    upstreamBase = config.amapWebApiBaseUrl;
  } else if (subPath.startsWith('/v3/vectormap')) {
    upstreamBase = config.amapFmapBaseUrl;
  }

  const upstreamUrl = new URL(subPath, upstreamBase);
  reqUrl.searchParams.forEach((value, key) => {
    if (key.toLowerCase() !== 'jscode') {
      upstreamUrl.searchParams.append(key, value);
    }
  });
  upstreamUrl.searchParams.set('jscode', jscode);

  try {
    const upstreamResp = await fetch(upstreamUrl, {
      method: req.method,
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    });
    const buf = Buffer.from(await upstreamResp.arrayBuffer());
    res.writeHead(upstreamResp.status, {
      'Content-Type': upstreamResp.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': upstreamResp.headers.get('cache-control') || 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (err) {
    const msg = redactSecret(err instanceof Error ? err.message : 'Upstream failed', jscode);
    sendJson(res, 502, { status: '0', info: msg });
  }
}

export function createVeloraServer(rawConfig: ServerConfig): {
  server: http.Server;
  wss: WebSocketServer;
} {
  const config: Required<ServerConfig> = {
    defaultServerAk: rawConfig.defaultServerAk,
    browserMapAk: rawConfig.browserMapAk ?? '',
    amapJsKey: rawConfig.amapJsKey ?? '',
    amapSecurityJsCode: rawConfig.amapSecurityJsCode ?? '',
    staticDir: rawConfig.staticDir,
    baiduHttpBaseUrl: rawConfig.baiduHttpBaseUrl ?? DEFAULT_BAIDU_HTTP_BASE,
    baiduHorizonWsUrl: rawConfig.baiduHorizonWsUrl ?? DEFAULT_BAIDU_HORIZON_WS,
    amapWebApiBaseUrl: rawConfig.amapWebApiBaseUrl ?? DEFAULT_AMAP_WEBAPI_BASE,
    amapFmapBaseUrl: rawConfig.amapFmapBaseUrl ?? DEFAULT_AMAP_FMAP_BASE,
    amapRestApiBaseUrl: rawConfig.amapRestApiBaseUrl ?? DEFAULT_AMAP_RESTAPI_BASE,
    upstreamTimeoutMs: rawConfig.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS,
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const { pathname } = reqUrl;

    try {
      if (pathname === '/api/health') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, message: 'Method not allowed' });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          configured: config.defaultServerAk.trim().length > 0,
        });
        return;
      }

      if (pathname === '/api/config') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, message: 'Method not allowed' });
          return;
        }
        const browserMapAk = config.browserMapAk.trim();
        const amapJsKey = config.amapJsKey.trim();
        const amapSecurityConfigured = config.amapSecurityJsCode.trim().length > 0;
        sendJson(res, 200, {
          amapJsKey,
          amapConfigured: amapJsKey.length > 0 && amapSecurityConfigured,
          browserMapAk,
          browserMapConfigured: browserMapAk.length > 0,
        });
        return;
      }

      if (pathname === '/_AMapService' || pathname.startsWith('/_AMapService/')) {
        await handleAmapServiceProxy(reqUrl, req, res, config);
        return;
      }

      if (pathname === '/api/cruise/detection') {
        await handleCruiseProxy('detection', reqUrl, req, res, config);
        return;
      }

      if (pathname === '/api/cruise/refresh') {
        await handleCruiseProxy('refresh', reqUrl, req, res, config);
        return;
      }

      if (pathname === '/api/lamp/static') {
        await handleLampStaticProxy(req, res, config);
        return;
      }

      if (pathname === '/api/lamp/dynamic') {
        await handleLampDynamicProxy(reqUrl, req, res, config);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { status: 404, message: 'Not found' });
        return;
      }

      await serveStatic(reqUrl, req, res, config.staticDir);
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { status: -1, message: 'Internal server error' });
      }
    }
  });

  const wss = attachHorizonWsProxy(server, config);
  return { server, wss };
}
