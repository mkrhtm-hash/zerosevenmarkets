'use strict';
// Simulated PSP hosted pages and the signed webhook endpoint (PSP-02..04).
// The hosted pages are served from the PSP side: card data posted here goes to the simulator only,
// is tokenised immediately and never reaches the broker's database or logs (PAY-07).
const { HttpError } = require('../lib/http');

module.exports = function (r, app) {
  const psp = app.psp;
  const html = (body) => ({ __raw: true, body, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const back = (title, msg) => html(psp.page(title, `<p>${msg}</p><p><a href="/#/portal/cashier">Return to ZeroSevenMarkets</a></p>`));
  const METHOD_OK = ['card', 'skrill', 'neteller', 'local_bank', 'usdt'];

  r.get('/psp-sim/:method/:uid', (ctx) => {
    if (!METHOD_OK.includes(ctx.params.method)) throw new HttpError(404, 'NOT_FOUND');
    return html(psp.render(ctx.params.method, ctx.params.uid));
  });
  r.post('/psp-sim/3ds/:ch', { noCsrf: true }, (ctx) => {
    const res = psp.complete3ds(ctx.params.ch, ctx.body.code);
    if (res.error) return back('3-D Secure', res.error);
    return res.declined ? back('Payment declined', 'The issuer declined the payment (3-D Secure failed).') : back('Payment approved', 'Payment approved. Your account will be credited in a few seconds.');
  });
  r.post('/psp-sim/:method/:uid', { noCsrf: true }, (ctx) => {
    const { method, uid } = ctx.params; const b = ctx.body || {};
    let res;
    if (method === 'card') res = psp.processCard(uid, b);
    else if (method === 'skrill' || method === 'neteller') res = psp.ewallet(uid, method, b);
    else if (method === 'local_bank') res = psp.local(uid, b);
    else if (method === 'usdt') res = psp.crypto(uid, b);
    else throw new HttpError(404, 'NOT_FOUND');
    if (res.error) return html(psp.render(method, uid, res.error));
    if (res.challenge) return html(psp.render3ds(res.challenge));
    if (res.declined) return back('Payment declined', `The payment was declined (${String(res.declined).replace(/[^a-z0-9_]/gi, '')}). No money was taken.`);
    if (res.pendingConfirmations) return back('Waiting for confirmations', 'Transfer detected. Your account is credited after network confirmations and blockchain screening.');
    return back('Payment approved', 'Payment approved. Your account will be credited in a few seconds.');
  });
  // Webhook endpoint for PSP callbacks: HMAC-verified and de-duplicated by event id.
  r.post('/api/psp/:psp/callback', { noCsrf: true }, (ctx) => app.payments.handleCallback(ctx.params.psp, ctx.raw || '', ctx.req.headers['x-signature']));
};
