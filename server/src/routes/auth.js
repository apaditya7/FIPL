import { Router } from 'express';
import { authenticateUser } from '../services/leagueService.js';

export const authRouter = Router();

authRouter.post('/login', (req, res) => {
  const { userId, password } = req.body || {};
  const user = authenticateUser(userId, password);

  if (!user) {
    return res.status(401).json({ error: 'Invalid login.' });
  }

  return res.json({ user });
});
