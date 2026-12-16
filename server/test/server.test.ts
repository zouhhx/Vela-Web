import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createVeloraServer, redactSecret } from '../src/server.js';

interface CapturedRequest {
  method: string;
  url: string;
  body: string;
}

describe('velora-web-server same-origin proxy', () => {
  let upstreamServer: http.Server;
  let upstreamWss: WebSocketServer;
  let upstreamPort: number;
  let capturedHttp: CapturedRequest[] = [];
  let capturedWsMessages: string[] = [];

  let proxyServer: http.Server;
  let proxyPort: number;
  let staticDir: string;

  beforeAll(async () => {
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'velora-web-static-'));
    await fs.writeFile(
      path.join(staticDir, 'index.html'),
      '<!doctype html><html><head><title>Velora</title></head><body><h1>Velora</h1></body></html>',
    );
    await fs.writeFile(path.join(staticDir, 'manifest.webmanifest'), '{"name":"Velora"}');
    await fs.writeFile(path.join(staticDir, 'sw.js'), '// sw');
    await fs.mkdir(path.join(staticDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(staticDir, 'assets', 'bundle-abc123.js'), 'console.log("ok");');
    await fs.writeFile(path.join(staticDir, 'app.js'), 'console.log("ok");');

    upstreamServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks).toString('utf8');
      capturedHttp.push({ method: req.method || 'GET', url: req.url || '/', body });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 0, message: 'ok', result: { routes: [] } }));
    });

    upstreamWss = new WebSocketServer({ server: upstreamServer, path: '/websocket' });
    upstreamWss.on('connection', (ws) => {
      ws.on('message', (raw) => {
        const text = raw.toString();
        capturedWsMessages.push(text);
        const parsed = JSON.parse(text) as { qt?: string; data?: { ak?: string } };
        if (parsed.qt === 'auth') {
          ws.send(JSON.stringify({ qt: 'auth', data: { status: 0, message: `authed:${parsed.data?.ak}` } }));
        } else {
          ws.send(JSON.stringify({ qt: 'horizon', data: { ack: [1] } }));
        }
      });
    });

    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
    upstreamPort = (upstreamServer.address() as AddressInfo).port;

    const created = createVeloraServer({
      defaultServerAk: 'TEST_DEFAULT_AK_999',
      browserMapAk: 'TEST_BROWSER_AK_456',
      amapJsKey: 'TEST_AMAP_KEY_789',
      amapSecurityJsCode: 'TEST_AMAP_SECRET_XYZ',
      staticDir,
      baiduHttpBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      baiduHorizonWsUrl: `ws://127.0.0.1:${upstreamPort}/websocket`,
      amapWebApiBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      amapFmapBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      amapRestApiBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      upstreamTimeoutMs: 5_000,
      enableReservedProxies: true,
    });
    proxyServer = created.server;
    await new Promise<void>((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
    proxyPort = (proxyServer.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
    await fs.rm(staticDir, { recursive: true, force: true });
  });

  it('exposes sanitized /api/health without leaking AK', async () => {
    const resp = await fetch(`http://127.0.0.1:${proxyPort}/api/health`);
    expect(resp.status).toBe(200);
    const text = await resp.text();
    expect(text).not.toContain('TEST_DEFAULT_AK_999');
    expect(text).not.toContain('TEST_BROWSER_AK_456');
    expect(JSON.parse(text)).toEqual({ ok: true, configured: true });
  });

  it('exposes optional browser map config via /api/config without leaking server AK or AMap secret', async () => {
    const resp = await fetch(`http://127.0.0.1:${proxyPort}/api/config`);
    expect(resp.status).toBe(200);
    expect(resp.headers.get('cache-control')).toBe('no-store');
    const text = await resp.text();
    expect(text).not.toContain('TEST_DEFAULT_AK_999');
    expect(text).not.toContain('TEST_AMAP_SECRET_XYZ');
    expect(JSON.parse(text)).toEqual({
      amapJsKey: 'TEST_AMAP_KEY_789',
      amapConfigured: true,
      browserMapAk: 'TEST_BROWSER_AK_456',
      browserMapConfigured: true,
    });
  });

  it('proxies /_AMapService/* and injects server-side jscode without trusting client jscode', async () => {
    capturedHttp = [];
    const styleResp = await fetch(
      `http://127.0.0.1:${proxyPort}/_AMapService/v4/map/styles?key=TEST_AMAP_KEY_789&jscode=CLIENT_FORGED`,
    );
    expect(styleResp.status).toBe(200);
    expect(styleResp.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(capturedHttp).toHaveLength(1);
    const u1 = new URL(capturedHttp[0].url, 'http://localhost');
    expect(u1.pathname).toBe('/v4/map/styles');
    expect(u1.searchParams.get('jscode')).toBe('TEST_AMAP_SECRET_XYZ');

    const restResp = await fetch(
      `http://127.0.0.1:${proxyPort}/_AMapService/v3/config/district?keywords=nanjing`,
    );
    expect(restResp.status).toBe(200);
    expect(restResp.headers.get('cache-control')).toBe('no-store');
    const u2 = new URL(capturedHttp[1].url, 'http://localhost');
    expect(u2.pathname).toBe('/v3/config/district');
    expect(u2.searchParams.get('jscode')).toBe('TEST_AMAP_SECRET_XYZ');
  });

  it('proxies /api/cruise/detection with allowlisted params and default AK', async () => {
    capturedHttp = [];
    const resp = await fetch(
      `http://127.0.0.1:${proxyPort}/api/cruise/detection?origin=31.23,121.47&ext_info=20&coord_type=wgs84&ret_coordtype=gcj02&ak=CLIENT_QUERY_IGNORED&evil=1`,
    );
    expect(resp.status).toBe(200);
    expect(capturedHttp).toHaveLength(1);
    const u = new URL(capturedHttp[0].url, 'http://localhost');
    expect(u.pathname).toBe('/api_cruise/v1/detection');
    expect(u.searchParams.get('ak')).toBe('TEST_DEFAULT_AK_999');
    expect(u.searchParams.get('origin')).toBe('31.23,121.47');
    expect(u.searchParams.get('ext_info')).toBe('20');
    expect(u.searchParams.get('evil')).toBeNull();
  });

  it('prefers X-Velora-Server-Ak header over default AK on /api/cruise/refresh', async () => {
    capturedHttp = [];
    const resp = await fetch(
      `http://127.0.0.1:${proxyPort}/api/cruise/refresh?origin=31.23,121.47`,
      { headers: { 'X-Velora-Server-Ak': 'CUSTOM_USER_AK_123' } },
    );
    expect(resp.status).toBe(200);
    const u = new URL(capturedHttp[0].url, 'http://localhost');
    expect(u.pathname).toBe('/api_cruise/v1/refresh');
    expect(u.searchParams.get('ak')).toBe('CUSTOM_USER_AK_123');
  });

  it('proxies /api/lamp/static POST and /api/lamp/dynamic GET', async () => {
    capturedHttp = [];
    const staticResp = await fetch(`http://127.0.0.1:${proxyPort}/api/lamp/static`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ point_list: '[{"pt":"121.47,31.23"}]', coord_type: 'wgs84' }),
    });
    expect(staticResp.status).toBe(200);
    expect(capturedHttp[0].method).toBe('POST');
    expect(capturedHttp[0].url).toBe('/api_lamp_service/v1/static_lamp_search');
    const form = new URLSearchParams(capturedHttp[0].body);
    expect(form.get('ak')).toBe('TEST_DEFAULT_AK_999');
    expect(form.get('point_list')).toBe('[{"pt":"121.47,31.23"}]');

    const dynamicResp = await fetch(`http://127.0.0.1:${proxyPort}/api/lamp/dynamic?links=12345`);
    expect(dynamicResp.status).toBe(200);
    const dynUrl = new URL(capturedHttp[1].url, 'http://localhost');
    expect(dynUrl.pathname).toBe('/api_lamp_service/v1/dynamic_lamp_search');
    expect(dynUrl.searchParams.get('links')).toBe('12345');
    expect(dynUrl.searchParams.get('ak')).toBe('TEST_DEFAULT_AK_999');
  });

  it('proxies /ws/horizon and injects server AK into auth message', async () => {
    capturedWsMessages = [];
    const received = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${proxyPort}/ws/horizon`);
      ws.on('open', () => {
        ws.send(JSON.stringify({ id: 1, qt: 'auth', data: { ak: '', entity_id: 'web-1' } }));
      });
      ws.on('message', (data) => {
        const text = data.toString();
        ws.close();
        resolve(text);
      });
      ws.on('error', reject);
    });
    expect(JSON.parse(received)).toEqual({
      qt: 'auth',
      data: { status: 0, message: 'authed:TEST_DEFAULT_AK_999' },
    });
    expect(capturedWsMessages).toHaveLength(1);
    expect(JSON.parse(capturedWsMessages[0]).data.ak).toBe('TEST_DEFAULT_AK_999');
  });

  it('serves static files, injects public config & AMap preload into HTML without leaking secrets, and blocks path traversal', async () => {
    const indexResp = await fetch(`http://127.0.0.1:${proxyPort}/`);
    expect(indexResp.status).toBe(200);
    const indexHtml = await indexResp.text();
    expect(indexHtml).toContain('Velora');
    expect(indexHtml).toContain('window.__VELORA_CONFIG__=');
    expect(indexHtml).toContain('TEST_AMAP_KEY_789');
    expect(indexHtml).toContain('id="velora-amap-sdk"');
    expect(indexHtml).toContain('window._AMapSecurityConfig');
    expect(indexHtml).not.toContain('TEST_DEFAULT_AK_999');
    expect(indexHtml).not.toContain('TEST_AMAP_SECRET_XYZ');

    const spaResp = await fetch(`http://127.0.0.1:${proxyPort}/accel`);
    expect(spaResp.status).toBe(200);
    expect(await spaResp.text()).toContain('Velora');

    const jsResp = await fetch(`http://127.0.0.1:${proxyPort}/app.js`);
    expect(jsResp.status).toBe(200);
    expect(jsResp.headers.get('content-type')).toContain('javascript');
    expect(jsResp.headers.get('cache-control')).toBe('public, max-age=86400');

    const manifestResp = await fetch(`http://127.0.0.1:${proxyPort}/manifest.webmanifest`);
    expect(manifestResp.status).toBe(200);
    expect(manifestResp.headers.get('cache-control')).toBe('no-cache');

    const swResp = await fetch(`http://127.0.0.1:${proxyPort}/sw.js`);
    expect(swResp.status).toBe(200);
    expect(swResp.headers.get('cache-control')).toBe('no-cache');

    const hashedResp = await fetch(`http://127.0.0.1:${proxyPort}/assets/bundle-abc123.js`);
    expect(hashedResp.status).toBe(200);
    expect(hashedResp.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const traversalStatus = await new Promise<number>((resolve, reject) => {
      const req = http.get(
        { hostname: '127.0.0.1', port: proxyPort, path: '/%2e%2e/package.json' },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
    });
    expect(traversalStatus).toBe(403);
  });

  it('returns 503 when neither default AK nor override header is configured', async () => {
    const unconfigured = createVeloraServer({
      defaultServerAk: '',
      staticDir,
      baiduHttpBaseUrl: `http://127.0.0.1:${upstreamPort}`,
    });
    await new Promise<void>((resolve) => unconfigured.server.listen(0, '127.0.0.1', resolve));
    const port = (unconfigured.server.address() as AddressInfo).port;
    try {
      const health = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(await health.json()).toEqual({ ok: true, configured: false });

      const cruise = await fetch(`http://127.0.0.1:${port}/api/cruise/detection?origin=31,121`);
      expect(cruise.status).toBe(503);
    } finally {
      await new Promise<void>((resolve) => unconfigured.server.close(() => resolve()));
    }
  });

  it('redacts secret AK from URLs and messages', () => {
    const masked = redactSecret('fetch failed https://api.map.baidu.com/?ak=MY_SECRET_1234&x=1 MY_SECRET_1234', 'MY_SECRET_1234');
    expect(masked).not.toContain('MY_SECRET_1234');
    expect(masked).toContain('ak=[REDACTED]');
  });

  it('blocks /_AMapService SSRF protocol-relative paths, traversal, and non-allowlisted REST routes', async () => {
    capturedHttp = [];

    const rawGet = (rawPath: string) =>
      new Promise<number>((resolve, reject) => {
        const req = http.get({ hostname: '127.0.0.1', port: proxyPort, path: rawPath }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
      });

    // Protocol-relative host override attempt must never forward jscode upstream
    expect(await rawGet('/_AMapService//attacker.example/steal?x=1')).toBe(400);
    expect(await rawGet('/_AMapService/v4/map/%2e%2e/secret')).toBe(400);
    expect(await rawGet('/_AMapService/v4/map/styles/../../secret')).toBe(400);
    // Arbitrary high-cost AMap REST endpoints are blocked by allowlist
    expect(await rawGet('/_AMapService/v3/place/text?keywords=coffee')).toBe(403);
    expect(await rawGet('/_AMapService/v3/direction/driving?origin=1,1&destination=2,2')).toBe(403);
    expect(capturedHttp).toHaveLength(0);
  });

  it('validates /api/cruise parameters and rejects cross-origin proxy requests', async () => {
    capturedHttp = [];

    // Missing or malformed origin
    const noOrigin = await fetch(`http://127.0.0.1:${proxyPort}/api/cruise/detection`);
    expect(noOrigin.status).toBe(400);
    const badOrigin = await fetch(
      `http://127.0.0.1:${proxyPort}/api/cruise/detection?origin=not-a-coord`,
    );
    expect(badOrigin.status).toBe(400);

    // Oversized point_list
    const hugePointList = '121.47,31.23;'.repeat(500);
    const oversized = await fetch(
      `http://127.0.0.1:${proxyPort}/api/cruise/detection?origin=31.23,121.47&point_list=${encodeURIComponent(hugePointList)}`,
    );
    expect(oversized.status).toBe(400);

    // Invalid custom AK header
    const badAk = await fetch(
      `http://127.0.0.1:${proxyPort}/api/cruise/detection?origin=31.23,121.47`,
      { headers: { 'X-Velora-Server-Ak': 'x'.repeat(200) } },
    );
    expect(badAk.status).toBe(400);

    // Cross-origin Origin header rejected on proxy endpoints
    const crossOriginCruise = await fetch(
      `http://127.0.0.1:${proxyPort}/api/cruise/detection?origin=31.23,121.47`,
      { headers: { Origin: 'https://evil.example' } },
    );
    expect(crossOriginCruise.status).toBe(403);

    const crossOriginAmap = await fetch(
      `http://127.0.0.1:${proxyPort}/_AMapService/v4/map/styles?key=TEST_AMAP_KEY_789`,
      { headers: { Origin: 'https://evil.example' } },
    );
    expect(crossOriginAmap.status).toBe(403);

    expect(capturedHttp).toHaveLength(0);
  });

  it('disables reserved /api/lamp/* and /ws/horizon proxies by default and returns 404 for HTTP /ws/*', async () => {
    capturedHttp = [];
    const defaultSec = createVeloraServer({
      defaultServerAk: 'TEST_DEFAULT_AK_999',
      staticDir,
      baiduHttpBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      baiduHorizonWsUrl: `ws://127.0.0.1:${upstreamPort}/websocket`,
    });
    await new Promise<void>((resolve) => defaultSec.server.listen(0, '127.0.0.1', resolve));
    const port = (defaultSec.server.address() as AddressInfo).port;

    try {
      const lampStatic = await fetch(`http://127.0.0.1:${port}/api/lamp/static`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ point_list: '[]' }),
      });
      expect(lampStatic.status).toBe(503);

      const lampDyn = await fetch(`http://127.0.0.1:${port}/api/lamp/dynamic?links=1`);
      expect(lampDyn.status).toBe(503);

      // Plain HTTP GET to /ws/horizon returns 404 JSON instead of SPA index.html
      const plainWs = await fetch(`http://127.0.0.1:${port}/ws/horizon`);
      expect(plainWs.status).toBe(404);

      // WebSocket upgrade to /ws/horizon is rejected with 503
      const wsStatus = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/horizon`);
        ws.on('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.on('open', () => {
          ws.close();
          resolve(101);
        });
        ws.on('error', (err) => {
          // ignore expected error after unexpected-response
          if (!String(err).includes('Unexpected server response')) reject(err);
        });
      });
      expect(wsStatus).toBe(503);
      expect(capturedHttp).toHaveLength(0);
    } finally {
      await new Promise<void>((resolve) => defaultSec.server.close(() => resolve()));
    }
  });

  it('enforces per-IP rate limits using rightmost X-Forwarded-For behind loopback proxy', async () => {
    const limited = createVeloraServer({
      defaultServerAk: 'TEST_DEFAULT_AK_999',
      staticDir,
      baiduHttpBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      cruiseRateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });
    await new Promise<void>((resolve) => limited.server.listen(0, '127.0.0.1', resolve));
    const port = (limited.server.address() as AddressInfo).port;

    try {
      // Attacker spoofs leading X-Forwarded-For, while Caddy appends the real client IP at the end
      const r1 = await fetch(`http://127.0.0.1:${port}/api/cruise/detection?origin=31.23,121.47`, {
        headers: { 'X-Forwarded-For': '10.0.0.1, 203.0.113.9' },
      });
      const r2 = await fetch(`http://127.0.0.1:${port}/api/cruise/detection?origin=31.23,121.47`, {
        headers: { 'X-Forwarded-For': '10.0.0.2, 203.0.113.9' },
      });
      const r3 = await fetch(`http://127.0.0.1:${port}/api/cruise/detection?origin=31.23,121.47`, {
        headers: { 'X-Forwarded-For': '10.0.0.3, 203.0.113.9' },
      });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      // A different real client IP gets its own independent bucket
      const rOther = await fetch(
        `http://127.0.0.1:${port}/api/cruise/detection?origin=31.23,121.47`,
        { headers: { 'X-Forwarded-For': '203.0.113.10' } },
      );
      expect(rOther.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => limited.server.close(() => resolve()));
    }
  });
});
