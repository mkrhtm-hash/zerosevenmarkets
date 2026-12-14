'use strict';
// Vercel serverless entry point.
// Vercel's file system is read-only except /tmp, and /tmp is wiped whenever an instance
// is recycled. The database therefore starts fresh (and is re-seeded with demo data) on
// every cold start. Set ZS_MASTER_KEY in Vercel so encryption keys stay stable.
process.env.ZS_DATA_DIR = process.env.ZS_DATA_DIR || '/tmp/zeroseven';
if (!process.env.ZS_ALWAYS_OPEN) process.env.ZS_ALWAYS_OPEN = '1';

const { createApp } = require('../src/app');
const { buildServer } = require('../src/server');

let server;
function getServer() {
  if (server) return server;
  const app = createApp({ alwaysOpen: process.env.ZS_ALWAYS_OPEN === '1', quiet: true });
  try { require('../scripts/seed').seed(app, { log: () => {} }); } catch (e) { console.error('seed failed', e.message); }
  app.start();
  server = buildServer(app, { dev: process.env.ZS_DEV === '1' });
  return server;
}

module.exports = (req, res) => { getServer().emit('request', req, res); };
