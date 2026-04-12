import { Router } from 'express';
import { getLeagueState, refetchTodayMatchIfMissing, runPendingSync, selectCaptain } from '../services/leagueService.js';

export const leagueRouter = Router();

leagueRouter.get('/state', async (req, res) => {
  try {
    const state = await getLeagueState();
    res.json(state);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

leagueRouter.post('/captain/select', async (req, res) => {
  try {
    const selection = await selectCaptain({
      userId: Number(req.body.userId),
      playerId: req.body.playerId,
      matchId: req.body.matchId,
    });

    res.json({ selection });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

leagueRouter.post('/fixture/refetch', async (_req, res) => {
  try {
    const result = await refetchTodayMatchIfMissing();
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

leagueRouter.post('/sync/run', async (_req, res) => {
  try {
    const result = await runPendingSync();
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
