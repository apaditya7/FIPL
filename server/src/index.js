import './loadEnv.js';
import cors from 'cors';
import express from 'express';
import { ensureSeeded, initDb } from './db.js';
import { leagueRouter } from './routes/league.js';
import { adminRouter } from './routes/admin.js';
import { startScheduler } from './services/scheduler.js';

const app = express();
const port = Number(process.env.PORT || 4000);

initDb();
ensureSeeded();
startScheduler();

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.use('/api/league', leagueRouter);
app.use('/api/admin', adminRouter);

app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
