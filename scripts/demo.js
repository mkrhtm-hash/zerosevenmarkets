'use strict';
// One-command demo: seeds the database if empty, then starts the server in 24/7 simulation mode
// (markets always open so the platform can be explored at weekends).
process.env.ZS_ALWAYS_OPEN = '1';
if (process.env.ZS_DEV === undefined) process.env.ZS_DEV = '1'; // demo: show the simulated e-mail/SMS outbox
const { createApp } = require('../src/app');
const { seed, printCredentials } = require('./seed');
const pre = createApp({ alwaysOpen: true, noJobs: true, quiet: true });
seed(pre);
pre.stop();
pre.db.close();
printCredentials();
require('../src/server.js').main();
