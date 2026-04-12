import '../../../server/src/loadEnv.js';
import { ensureAppReady } from '../../../server/src/bootstrap.js';
import { selectCaptain } from '../../../server/src/services/leagueService.js';
import { json, readJson } from '../../_lib/http.js';

export default async function handler(req, res) {
  try {
    await ensureAppReady();
    const body = await readJson(req);
    const selection = await selectCaptain({
      userId: Number(body.userId),
      playerId: body.playerId,
      matchId: body.matchId,
    });
    json(res, 200, { selection });
  } catch (error) {
    json(res, 400, { error: error.message });
  }
}
