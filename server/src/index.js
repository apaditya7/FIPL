import './loadEnv.js';
import cors from 'cors';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureAppReady } from './bootstrap.js';
import { leagueRouter } from './routes/league.js';
import { adminRouter } from './routes/admin.js';
import { startScheduler } from './services/scheduler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const port = Number(process.env.PORT || 4000);

async function start() {
  await ensureAppReady();

  if (process.env.ENABLE_SCHEDULER === 'true') {
    startScheduler();
  }

  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/league', leagueRouter);
  app.use('/api/admin', adminRouter);

  const distPath = path.resolve(__dirname, '../../web/dist');
  app.use(express.static(distPath));
  app.get('/{*path}', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));

  app.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
