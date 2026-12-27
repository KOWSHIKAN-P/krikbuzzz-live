import 'dotenv/config';
import http from 'node:http';
import { initDb, closeDb } from './db.js';
import { PubSubBus } from './pubsub.js';
import { attachWsHub } from './wsHub.js';
import { createApp } from './app.js';
import { startSimulator } from './simulator.js';

const PORT = Number(process.env.PORT || 4000);

async function main() {
  const db = initDb();
  const pubsub = new PubSubBus(process.env.REDIS_URL);
  await pubsub.connect();

  const app = createApp({ db, pubsub });
  const server = http.createServer(app);
  const wsHub = attachWsHub(server, db, pubsub);

  let simulator = null;
  if (process.env.SIMULATOR_ENABLED !== 'false') {
    simulator = startSimulator(db, pubsub, {
      matchId: 'demo',
      intervalMs: Number(process.env.SIMULATOR_INTERVAL_MS || 2500)
    });
  }

  server.listen(PORT, () => {
    console.log(`Krikbuzz Live server listening on http://localhost:${PORT} (pubsub: ${pubsub.mode})`);
  });

  const shutdown = async () => {
    simulator?.stop();
    wsHub.close();
    await pubsub.close();
    closeDb();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
