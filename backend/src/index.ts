import { createApp } from './app.js';
import { config } from './config/env.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';

await migrate();
const server = createApp().listen(config.port, () => console.log(`API listening on :${config.port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => void pool.end()));
}
