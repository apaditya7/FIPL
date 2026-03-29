import '../../../server/src/loadEnv.js';
import { ensureAppReady } from '../../../server/src/bootstrap.js';
import { refetchTodayMatchIfMissing } from '../../../server/src/services/leagueService.js';
import { json } from '../../_lib/http.js';

export default async function handler(_req, res) {
  try {
    await ensureAppReady();
    const result = await refetchTodayMatchIfMissing();
    json(res, 200, result);
  } catch (error) {
    json(res, 400, { error: error.message });
  }
}
