import { Router } from 'express';
import { ensureTodayCaptainsLocked, getAdminStatus, runDailySync } from '../services/leagueService.js';

export const adminRouter = Router();

function requireAdmin(req, res, next) {
  const expectedKey = process.env.ADMIN_KEY || 'local-admin';
  const isAdmin = req.headers['x-admin-key'] === expectedKey;
  if (!isAdmin) {
    return res.status(403).json({ error: 'Admin access required.' });
  }

  return next();
}

adminRouter.use(requireAdmin);

adminRouter.get('/status', async (_req, res) => {
  try {
    const status = await getAdminStatus();
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

adminRouter.post('/sync', async (req, res) => {
  try {
    const result = await runDailySync(req.body.targetDate, { force: Boolean(req.body.force) });
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

adminRouter.post('/lock-today', async (_req, res) => {
  try {
    const result = await ensureTodayCaptainsLocked();
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
