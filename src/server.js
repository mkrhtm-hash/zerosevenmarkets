'use strict';
// HTTP server: static front end, JSON API, Server-Sent Events, simulated PSP hosted pages.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./app');
const { Router, HttpError, readBody, parseCookies, cookie, send, SEC_HEADERS } = require('./lib/http');
const C = require('./lib/crypto');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
const STAFF = ['support', 'compliance', 'mlro', 'dealer', 'finance', 'partnerships', 'admin'];

function buildServer(app, { dev = false } = {}) {
  const r = new Router();
  const ctxApi = { STAFF, dev };
  require('./api/public')(r, app, ctxApi);
  require('./api/account')(r, app, ctxApi);
  require('./api/trader')(r, app, ctxApi);
  require('./api/partner')(r, app, ctxApi);
  require('./api/backoffice')(r, app, ctxApi);
  require('./api/psp')(r, app, ctxApi);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const cookies = parseCookies(req.headers.cookie);
    const setCookies = [];
    let devKey = cookies.zs_dev;
    if (!devKey || devKey.length < 20) { devKey = C.token(24); setCookies.push(cookie('zs_dev', devKey, { maxAge: 31536000 })); }
    const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
    const ctx = { req, res, url, path: p, query: Object.fromEntries(url.searchParams), cookies, ip, devKey, setCookies, ua: req.headers['user-agent'] || '' };
    ctx.sess = app.auth.session(cookies.zs_sid);
    ctx.user = ctx.sess ? ctx.sess.user : null;

    const m = r.match(req.method, p);
    if (!m) {
      if (req.method === 'GET' && !p.startsWith('/api/')) return serveStatic(req, res, p, setCookies);
      return send(res, 404, { error: 'NOT_FOUND' });
    }
    const o = m.route.opts;
    try {
      if (p.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method) && !o.noCsrf && req.headers['x-zs'] !== '1') throw new HttpError(403, 'CSRF');
      if (o.auth || o.twofa || o.roles) {
        if (!ctx.user) throw new HttpError(401, 'AUTH_REQUIRED');
        if (o.roles && !o.roles.includes(ctx.user.role) && !(o.roles.includes('client') && ctx.user.role === 'ib')) throw new HttpError(403, 'FORBIDDEN');
        if (o.roles && o.roles.some((x) => STAFF.includes(x)) && STAFF.includes(ctx.user.role) && !ctx.sess.twofa) throw new HttpError(401, 'TWO_FACTOR_REQUIRED');
        if (o.twofa && !ctx.sess.twofa) throw new HttpError(401, 'TWO_FACTOR_REQUIRED');
      }
      ctx.params = m.params;
      if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
        const raw = await readBody(req, o.bodyLimit || 12 * 1024 * 1024);
        ctx.raw = raw.toString('utf8');
        const ct = req.headers['content-type'] || '';
        if (ct.includes('application/json') && ctx.raw) { try { ctx.body = JSON.parse(ctx.raw); } catch { throw new HttpError(400, 'BAD_JSON'); } }
        else if (ct.includes('application/x-www-form-urlencoded')) ctx.body = Object.fromEntries(new URLSearchParams(ctx.raw));
        else ctx.body = {};
      } else ctx.body = {};
      const out = await m.route.handler(ctx);
      if (res.writableEnded || out === undefined && res.headersSent) return;
      const headers = setCookies.length ? { 'Set-Cookie': setCookies } : {};
      if (out && out.__raw) return send(res, out.status || 200, out.body, { ...headers, ...out.headers });
      if (out && out.__redirect) { res.writeHead(302, { ...SEC_HEADERS, Location: out.__redirect, ...headers }); return res.end(); }
      return send(res, 200, out ?? { ok: true }, headers);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message !== e.code ? e.message : undefined, ...(e.extra || {}) }, setCookies.length ? { 'Set-Cookie': setCookies } : {});
      app.log.error('request failed', { path: p, err: e.message, stack: (e.stack || '').split('\n').slice(0, 4).join(' | ') });
      return send(res, 500, { error: 'INTERNAL_ERROR' });
    }
  }

  function serveStatic(req, res, p, setCookies) {
    let f = p === '/' ? '/index.html' : decodeURIComponent(p);
    const full = path.normalize(path.join(PUBLIC, f));
    if (!full.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) {
        const idx = path.join(PUBLIC, 'index.html');
        return fs.readFile(idx, (e2, b) => send(res, e2 ? 404 : 200, e2 ? 'Not found' : b, { 'Content-Type': MIME['.html'], ...(setCookies.length ? { 'Set-Cookie': setCookies } : {}) }));
      }
      const ext = path.extname(full);
      res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300', ...(setCookies.length ? { 'Set-Cookie': setCookies } : {}) });
      fs.createReadStream(full).pipe(res);
    });
  }

  return http.createServer((req, res) => { handle(req, res).catch((e) => { app.log.error('fatal', { err: e.message }); send(res, 500, { error: 'INTERNAL_ERROR' }); }); });
}

function main() {
  const alwaysOpen = process.env.ZS_ALWAYS_OPEN === '1';
  const dev = process.env.ZS_DEV === '1'; // dev helpers (simulated e-mail/SMS outbox, TOTP helper) only when asked for
  const app = createApp({ alwaysOpen });
  const server = buildServer(app, { dev });
  const port = +process.env.PORT || 3070;
  app.start();
  server.listen(port, () => {
    const eu = app.engine.instruments.get('EURUSD');
    const open = app.schedule.isOpen(eu);
    console.log(`\n  ZeroSevenMarkets running on http://localhost:${port}`);
    console.log(`  Markets: ${alwaysOpen ? '24/7 simulation mode (ZS_ALWAYS_OPEN=1)' : open ? 'open (real trading hours, server time UTC+2)' : 'CLOSED now (real trading hours). Run "npm run demo" for 24/7 simulation.'}`);
    console.log(`  Dev helpers: ${dev ? 'on (/#/dev outbox, TOTP helper). Never enable in production.' : 'off'}\n`);
  });
  const stop = () => { app.stop(); server.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return { app, server };
}

if (require.main === module) main();

module.exports = { buildServer, main };
