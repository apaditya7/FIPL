import '../../server/src/loadEnv.js';
import { ensureAppReady } from '../../server/src/bootstrap.js';
import { getLeagueState } from '../../server/src/services/leagueService.js';
import { json } from '../_lib/http.js';

export default async function handler(_req, res) {
  try {
    await ensureAppReady();
    const state = await getLeagueState();
    json(res, 200, state);
  } catch (error) {
    json(res, 500, { error: error.message });
  }
}
