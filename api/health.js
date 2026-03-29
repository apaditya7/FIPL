import '../server/src/loadEnv.js';
import { ensureAppReady } from '../server/src/bootstrap.js';
import { json } from './_lib/http.js';

export default async function handler(_req, res) {
  try {
    await ensureAppReady();
    json(res, 200, { ok: true });
  } catch (error) {
    json(res, 500, { error: error.message });
  }
}
