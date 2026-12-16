'use strict';

const http = require('node:http');
const path = require('node:path');
const { Store } = require('./src/store');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'applications.json');

async function main() {
  const store = new Store(DATA_FILE);
  await store.init();

  const server = http.createServer(createApp({ store, publicDir: path.join(__dirname, 'public') }));
  server.listen(PORT, () => {
    console.log(`Job Tracker running at http://localhost:${PORT}  (data: ${DATA_FILE})`);
  });

  // Let in-flight requests (and their disk writes) finish before exiting.
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
