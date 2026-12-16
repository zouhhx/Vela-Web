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
  /** Reserved Baidu Horizon WS & Lamp proxies stay disabled until AK is renewed. */
  enableReservedProxies?: boolean;
  rateLimitWindowMs?: number;
  cruiseRateLimitMax?: number;
  amapRateLimitMax?: number;
  lampRateLimitMax?: number;
  metaRateLimitMax?: number;
  wsMaxConnections?: number;
  wsMaxConnectionsPerIp?: number;
  wsMaxPayloadBytes?: number;
}

const DEFAULT_BAIDU_HTTP_BASE = 'https://api.map.baidu.com';
const DEFAULT_BAIDU_HORIZON_WS = 'wss://api.map.baidu.com/websocket';
const DEFAULT_AMAP_WEBAPI_BASE = 'https://webapi.amap.com';
const DEFAULT_AMAP_FMAP_BASE = 'https://fmap01.amap.com';
const DEFAULT_AMAP_RESTAPI_BASE = 'https://restapi.amap.com';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_CRUISE_RATE_LIMIT_MAX = 12;
const DEFAULT_AMAP_RATE_LIMIT_MAX = 180;
const DEFAULT_LAMP_RATE_LIMIT_MAX = 30;
const DEFAULT_META_RATE_LIMIT_MAX = 60;
const DEFAULT_WS_MAX_CONNECTIONS = 16;
const DEFAULT_WS_MAX_CONNECTIONS_PER_IP = 2;
const DEFAULT_WS_MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_CRUISE_QUERY_LENGTH = 8_192;
const MAX_AMAP_QUERY_LENGTH = 2_048;
const MAX_POINT_LIST_LENGTH = 4_096;
const MAX_LINKS_LENGTH = 1_024;
const MAX_AK_HEADER_LENGTH = 128;
const MAX_RATE_LIMIT_ENTRIES = 2_048;

const COORD_TYPE_ALLOWLIST = new Set(['wgs84', 'gcj02', 'bd09ll', 'bd09mc']);
const ORIGIN_COORD_RE = /^-?\d{1,3}(?:\.\d+)?,-?\d{1,3}(?:\.\d+)?$/;
const POINT_LIST_RE = /^[0-9.,;-]+$/;
const NUMERIC_PARAM_RE = /^-?[0-9.]+$/;
const ASCII_TOKEN_RE = /^[\x21-\x7e]+$/;
const SAFE_AMAP_SUBPATH_RE = /^\/[A-Za-z0-9/_.-]+$/;
const RAW_AMAP_FORBIDDEN_RE = /(\\|%5c|%2f|%2e|%00|\0|\.\.|\/\/)/i;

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

function isLoopbackAddress(addr: string): boolean {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export function resolveClientIp(req: IncomingMessage): string {
  const remote = (req.socket?.remoteAddress || '').trim();
  if (remote && isLoopbackAddress(remote)) {
    const xff = req.headers['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff[xff.length - 1] : xff;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      // Caddy appends the direct peer IP as the rightmost entry, preventing client spoofing.
      const parts = raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
  }
  return remote || 'unknown';
}

function isCrossOriginRequest(req: IncomingMessage, checkReferer: boolean): boolean {
  const host = (req.headers.host || '').trim().toLowerCase();
  if (!host) return false;

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim().length > 0 && origin.trim() !== 'null') {
    try {
      const originHost = new URL(origin.trim()).host.toLowerCase();
      if (originHost !== host) return true;
    } catch {
      return true;
    }
  }

  if (checkReferer) {
    const referer = req.headers.referer;
    if (typeof referer === 'string' && referer.trim().length > 0) {
      try {
        const refHost = new URL(referer.trim()).host.toLowerCase();
        if (refHost !== host) return true;
      } catch {
        return true;
      }
    }
  }

  return false;
}

class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>();

  constructor(private readonly windowMs: number) {}

  consume(bucketKey: string, limit: number, nowMs: number = Date.now()): {
    allowed: boolean;
    retryAfterSec: number;
  } {
    if (limit <= 0) return { allowed: true, retryAfterSec: 0 };

    const existing = this.buckets.get(bucketKey);
    if (existing && existing.resetAtMs > nowMs) {
      if (existing.count >= limit) {
        const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
        return { allowed: false, retryAfterSec };
      }
      existing.count += 1;
      return { allowed: true, retryAfterSec: 0 };
    }

    if (this.buckets.size >= MAX_RATE_LIMIT_ENTRIES) {
      for (const [k, v] of this.buckets) {
        if (v.resetAtMs <= nowMs) this.buckets.delete(k);
      }
      if (this.buckets.size >= MAX_RATE_LIMIT_ENTRIES) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) this.buckets.delete(oldestKey);
      }
    }

    this.buckets.set(bucketKey, { count: 1, resetAtMs: nowMs + this.windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
}

function sendRateLimited(res: ServerResponse, retryAfterSec: number): void {
  const payload = JSON.stringify({ status: 429, message: 'Too many requests' });
  res.writeHead(429, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': String(retryAfterSec),
  });
  res.end(payload);
}

function resolveAk(req: IncomingMessage, defaultAk: string): { ak: string; invalidOverride: boolean } {
  const headerVal = req.headers['x-velora-server-ak'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const override = typeof raw === 'string' ? raw.trim() : '';
  if (override.length > 0) {
    if (override.length > MAX_AK_HEADER_LENGTH || !ASCII_TOKEN_RE.test(override)) {
      return { ak: '', invalidOverride: true };
    }
    return { ak: override, invalidOverride: false };
  }
  return { ak: defaultAk.trim(), invalidOverride: false };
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
  if (reqUrl.search.length > MAX_CRUISE_QUERY_LENGTH) {
    sendJson(res, 400, { status: 400, message: 'Query string too long' });
    return;
  }

  const { ak, invalidOverride } = resolveAk(req, config.defaultServerAk);
  if (invalidOverride) {
    sendJson(res, 400, { status: 400, message: 'Invalid server AK header' });
    return;
  }
  if (!ak) {
    sendJson(res, 503, { status: 401, message: 'Server AK not configured' });
    return;
  }

  const originVal = reqUrl.searchParams.get('origin')?.trim() ?? '';
  if (!originVal || originVal.length > 48 || !ORIGIN_COORD_RE.test(originVal)) {
    sendJson(res, 400, { status: 400, message: 'Invalid origin parameter' });
    return;
  }

  const pointListVal = reqUrl.searchParams.get('point_list');
  if (
    pointListVal !== null &&
    (pointListVal.length > MAX_POINT_LIST_LENGTH ||
      (pointListVal.length > 0 && !POINT_LIST_RE.test(pointListVal)))
  ) {
    sendJson(res, 400, { status: 400, message: 'Invalid point_list parameter' });
    return;
  }

  for (const numKey of ['gps_direction', 'speed', 'ext_info'] as const) {
    const val = reqUrl.searchParams.get(numKey);
    if (val !== null && (val.length > 32 || !NUMERIC_PARAM_RE.test(val))) {
      sendJson(res, 400, { status: 400, message: `Invalid ${numKey} parameter` });
      return;
    }
  }

  for (const coordKey of ['coord_type', 'ret_coordtype'] as const) {
    const val = reqUrl.searchParams.get(coordKey);
    if (val !== null && !COORD_TYPE_ALLOWLIST.has(val)) {
      sendJson(res, 400, { status: 400, message: `Invalid ${coordKey} parameter` });
      return;
    }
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
      redirect: 'manual',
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
  if (!config.enableReservedProxies) {
    sendJson(res, 503, { status: 503, message: 'Reserved proxy disabled' });
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { status: 405, message: 'Method not allowed' });
    return;
  }
  const { ak, invalidOverride } = resolveAk(req, config.defaultServerAk);
  if (invalidOverride) {
    sendJson(res, 400, { status: 400, message: 'Invalid server AK header' });
    return;
  }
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
  const pointList = form.get('point_list');
  if (pointList !== null && pointList.length > MAX_POINT_LIST_LENGTH) {
    sendJson(res, 400, { status: 400, message: 'Invalid point_list parameter' });
    return;
  }
  if (!form.has('coord_type')) form.set('coord_type', 'wgs84');
  const coordType = form.get('coord_type');
  if (coordType !== null && !COORD_TYPE_ALLOWLIST.has(coordType)) {
    sendJson(res, 400, { status: 400, message: 'Invalid coord_type parameter' });
    return;
  }
  form.set('ak', ak);

  const upstreamUrl = new URL('/api_lamp_service/v1/static_lamp_search', config.baiduHttpBaseUrl);
  try {
    const upstreamResp = await fetch(upstreamUrl, {
      method: 'POST',
      redirect: 'manual',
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
  if (!config.enableReservedProxies) {
    sendJson(res, 503, { status: 503, message: 'Reserved proxy disabled' });
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { status: 405, message: 'Method not allowed' });
    return;
  }
  const { ak, invalidOverride } = resolveAk(req, config.defaultServerAk);
  if (invalidOverride) {
    sendJson(res, 400, { status: 400, message: 'Invalid server AK header' });
    return;
  }
  if (!ak) {
    sendJson(res, 503, { status: 401, message: 'Server AK not configured' });
    return;
  }
  const links = reqUrl.searchParams.get('links');
  if (links !== null && links.length > MAX_LINKS_LENGTH) {
    sendJson(res, 400, { status: 400, message: 'Invalid links parameter' });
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
      redirect: 'manual',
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

function buildPublicConfig(config: Required<ServerConfig>): {
  amapJsKey: string;
  amapConfigured: boolean;
  browserMapAk: string;
  browserMapConfigured: boolean;
} {
  const browserMapAk = config.browserMapAk.trim();
  const amapJsKey = config.amapJsKey.trim();
  const amapSecurityConfigured = config.amapSecurityJsCode.trim().length > 0;
  return {
    amapJsKey,
    amapConfigured: amapJsKey.length > 0 && amapSecurityConfigured,
    browserMapAk,
    browserMapConfigured: browserMapAk.length > 0,
  };
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function injectHtmlBootstrap(html: string, config: Required<ServerConfig>): string {
  const closeHeadIdx = html.indexOf('</head>');
  if (closeHeadIdx < 0) return html;
  const pub = buildPublicConfig(config);
  const lines: string[] = [];
  if (pub.amapConfigured) {
    lines.push(
      `<script>window.__VELORA_CONFIG__=${safeInlineJson(pub)};window._AMapSecurityConfig={serviceHost:location.origin+'/_AMapService'};window.__veloraAMapReady=function(){window.__veloraAMapLoaded=true;};</script>`,
    );
    lines.push(
      `<script id="velora-amap-sdk" async src="https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(pub.amapJsKey)}&callback=__veloraAMapReady"></script>`,
    );
  } else {
    lines.push(`<script>window.__VELORA_CONFIG__=${safeInlineJson(pub)};</script>`);
  }
  const snippet = lines.join('\n    ') + '\n  ';
  return html.slice(0, closeHeadIdx) + snippet + html.slice(closeHeadIdx);
}

async function serveStatic(
  reqUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
  config: Required<ServerConfig>,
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

  const rootResolved = path.resolve(config.staticDir);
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

  let content: Buffer = await fs.readFile(targetPath);
  if (ext === '.html') {
    const bootstrapped = injectHtmlBootstrap(content.toString('utf8'), config);
    content = Buffer.from(bootstrapped, 'utf8');
  }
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
  rateLimiter: FixedWindowRateLimiter,
): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: config.wsMaxPayloadBytes,
  });

  let activeTotal = 0;
  const activePerIp = new Map<string, number>();

  const rejectUpgrade = (socket: import('node:stream').Duplex, statusLine: string) => {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws/horizon') {
      socket.destroy();
      return;
    }
    if (!config.enableReservedProxies) {
      rejectUpgrade(socket, '503 Service Unavailable');
      return;
    }
    if (isCrossOriginRequest(req, false)) {
      rejectUpgrade(socket, '403 Forbidden');
      return;
    }
    const clientIp = resolveClientIp(req);
    const rate = rateLimiter.consume(`ws:${clientIp}`, config.cruiseRateLimitMax);
    if (!rate.allowed) {
      rejectUpgrade(socket, '429 Too Many Requests');
      return;
    }
    const ipCount = activePerIp.get(clientIp) ?? 0;
    if (activeTotal >= config.wsMaxConnections || ipCount >= config.wsMaxConnectionsPerIp) {
      rejectUpgrade(socket, '429 Too Many Requests');
      return;
    }

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, req);
    });
  });

  wss.on('connection', (clientWs: WebSocket, req: IncomingMessage) => {
    const clientIp = resolveClientIp(req);
    activeTotal += 1;
    activePerIp.set(clientIp, (activePerIp.get(clientIp) ?? 0) + 1);
    let released = false;
    const releaseSlot = () => {
      if (released) return;
      released = true;
      activeTotal = Math.max(0, activeTotal - 1);
      const next = (activePerIp.get(clientIp) ?? 1) - 1;
      if (next <= 0) activePerIp.delete(clientIp);
      else activePerIp.set(clientIp, next);
    };

    const { ak: headerAk, invalidOverride } = resolveAk(req, config.defaultServerAk);
    if (invalidOverride) {
      releaseSlot();
      clientWs.close(1008, 'Invalid AK header');
      return;
    }
    const upstreamWs = new WebSocket(config.baiduHorizonWsUrl, {
      handshakeTimeout: config.upstreamTimeoutMs,
    });
    const pendingToUpstream: string[] = [];

    const closeBoth = (code = 1000, reason = '') => {
      releaseSlot();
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
      releaseSlot();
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
      releaseSlot();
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

/**
 * Resolve an allowlisted AMap JS API 2.0 proxy subpath to its strict upstream base.
 * Rejects protocol-relative paths (`//evil.com`), traversal (`..`), encoded slashes,
 * and arbitrary high-cost REST endpoints (place search / routing / geocode) to prevent
 * SSRF and `jscode` exfiltration.
 */
function resolveAmapUpstreamTarget(
  rawUrl: string,
  reqUrl: URL,
  config: Required<ServerConfig>,
):
  | { ok: true; upstreamUrl: URL }
  | { ok: false; status: 400 | 403; info: string } {
  const rawPath = rawUrl.split('?')[0];
  if (!rawPath.startsWith('/_AMapService/')) {
    return { ok: false, status: 400, info: 'Invalid AMap service path' };
  }
  const rawSubPath = rawPath.slice('/_AMapService'.length);
  if (
    rawSubPath.length < 2 ||
    rawSubPath.length > 256 ||
    RAW_AMAP_FORBIDDEN_RE.test(rawSubPath) ||
    !SAFE_AMAP_SUBPATH_RE.test(rawSubPath)
  ) {
    return { ok: false, status: 400, info: 'Invalid AMap service path' };
  }

  const subPath = reqUrl.pathname.slice('/_AMapService'.length);
  if (subPath !== rawSubPath || !subPath.startsWith('/') || subPath.startsWith('//')) {
    return { ok: false, status: 400, info: 'Invalid AMap service path' };
  }

  let upstreamBase: string | null = null;
  if (subPath.startsWith('/v4/map/')) {
    upstreamBase = config.amapWebApiBaseUrl;
  } else if (subPath === '/v3/vectormap' || subPath.startsWith('/v3/vectormap/')) {
    upstreamBase = config.amapFmapBaseUrl;
  } else if (subPath.startsWith('/v3/config/') || subPath.startsWith('/v3/traffic/')) {
    upstreamBase = config.amapRestApiBaseUrl;
  }

  if (!upstreamBase) {
    return { ok: false, status: 403, info: 'AMap service path not allowed' };
  }

  const baseUrl = new URL(upstreamBase);
  const upstreamUrl = new URL(subPath, baseUrl);
  if (upstreamUrl.origin !== baseUrl.origin || upstreamUrl.pathname !== subPath) {
    return { ok: false, status: 400, info: 'Invalid AMap upstream origin' };
  }

  return { ok: true, upstreamUrl };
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
  if (reqUrl.search.length > MAX_AMAP_QUERY_LENGTH) {
    sendJson(res, 400, { status: '0', info: 'Query string too long' });
    return;
  }
  const jscode = config.amapSecurityJsCode.trim();
  if (!jscode) {
    sendJson(res, 503, { status: '0', info: 'AMap security code not configured' });
    return;
  }

  const resolved = resolveAmapUpstreamTarget(req.url || '/', reqUrl, config);
  if (!resolved.ok) {
    sendJson(res, resolved.status, { status: '0', info: resolved.info });
    return;
  }

  const { upstreamUrl } = resolved;
  reqUrl.searchParams.forEach((value, key) => {
    if (key.toLowerCase() !== 'jscode') {
      upstreamUrl.searchParams.append(key, value);
    }
  });
  upstreamUrl.searchParams.set('jscode', jscode);

  try {
    const upstreamResp = await fetch(upstreamUrl, {
      method: req.method,
      redirect: 'manual',
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    });
    const buf = Buffer.from(await upstreamResp.arrayBuffer());
    const defaultAmapCache =
      upstreamResp.status === 200 && upstreamUrl.pathname.startsWith('/v4/map/')
        ? 'private, max-age=3600'
        : 'no-store';
    res.writeHead(upstreamResp.status, {
      'Content-Type': upstreamResp.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': upstreamResp.headers.get('cache-control') || defaultAmapCache,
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
    enableReservedProxies: rawConfig.enableReservedProxies ?? false,
    rateLimitWindowMs: rawConfig.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS,
    cruiseRateLimitMax: rawConfig.cruiseRateLimitMax ?? DEFAULT_CRUISE_RATE_LIMIT_MAX,
    amapRateLimitMax: rawConfig.amapRateLimitMax ?? DEFAULT_AMAP_RATE_LIMIT_MAX,
    lampRateLimitMax: rawConfig.lampRateLimitMax ?? DEFAULT_LAMP_RATE_LIMIT_MAX,
    metaRateLimitMax: rawConfig.metaRateLimitMax ?? DEFAULT_META_RATE_LIMIT_MAX,
    wsMaxConnections: rawConfig.wsMaxConnections ?? DEFAULT_WS_MAX_CONNECTIONS,
    wsMaxConnectionsPerIp: rawConfig.wsMaxConnectionsPerIp ?? DEFAULT_WS_MAX_CONNECTIONS_PER_IP,
    wsMaxPayloadBytes: rawConfig.wsMaxPayloadBytes ?? DEFAULT_WS_MAX_PAYLOAD_BYTES,
  };

  const rateLimiter = new FixedWindowRateLimiter(config.rateLimitWindowMs);

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const { pathname } = reqUrl;
    const clientIp = resolveClientIp(req);

    try {
      if (pathname === '/api/health') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, message: 'Method not allowed' });
          return;
        }
        const rate = rateLimiter.consume(`meta:${clientIp}`, config.metaRateLimitMax);
        if (!rate.allowed) {
          sendRateLimited(res, rate.retryAfterSec);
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
        if (isCrossOriginRequest(req, true)) {
          sendJson(res, 403, { ok: false, message: 'Cross-origin request rejected' });
          return;
        }
        const rate = rateLimiter.consume(`meta:${clientIp}`, config.metaRateLimitMax);
        if (!rate.allowed) {
          sendRateLimited(res, rate.retryAfterSec);
          return;
        }
        sendJson(res, 200, buildPublicConfig(config));
        return;
      }

      if (pathname === '/_AMapService' || pathname.startsWith('/_AMapService/')) {
        if (isCrossOriginRequest(req, true)) {
          sendJson(res, 403, { status: '0', info: 'Cross-origin request rejected' });
          return;
        }
        const rate = rateLimiter.consume(`amap:${clientIp}`, config.amapRateLimitMax);
        if (!rate.allowed) {
          sendRateLimited(res, rate.retryAfterSec);
          return;
        }
        await handleAmapServiceProxy(reqUrl, req, res, config);
        return;
      }

      if (pathname === '/api/cruise/detection' || pathname === '/api/cruise/refresh') {
        if (isCrossOriginRequest(req, true)) {
          sendJson(res, 403, { status: 403, message: 'Cross-origin request rejected' });
          return;
        }
        const rate = rateLimiter.consume(`cruise:${clientIp}`, config.cruiseRateLimitMax);
        if (!rate.allowed) {
          sendRateLimited(res, rate.retryAfterSec);
          return;
        }
        const endpoint = pathname.endsWith('/detection') ? 'detection' : 'refresh';
        await handleCruiseProxy(endpoint, reqUrl, req, res, config);
        return;
      }

      if (pathname === '/api/lamp/static' || pathname === '/api/lamp/dynamic') {
        if (isCrossOriginRequest(req, true)) {
          sendJson(res, 403, { status: 403, message: 'Cross-origin request rejected' });
          return;
        }
        const rate = rateLimiter.consume(`lamp:${clientIp}`, config.lampRateLimitMax);
        if (!rate.allowed) {
          sendRateLimited(res, rate.retryAfterSec);
          return;
        }
        if (pathname === '/api/lamp/static') {
          await handleLampStaticProxy(req, res, config);
        } else {
          await handleLampDynamicProxy(reqUrl, req, res, config);
        }
        return;
      }

      if (pathname.startsWith('/api/') || pathname === '/ws' || pathname.startsWith('/ws/')) {
        sendJson(res, 404, { status: 404, message: 'Not found' });
        return;
      }

      await serveStatic(reqUrl, req, res, config);
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { status: -1, message: 'Internal server error' });
      }
    }
  });

  const wss = attachHorizonWsProxy(server, config, rateLimiter);
  return { server, wss };
}
