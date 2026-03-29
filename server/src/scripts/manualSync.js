import '../loadEnv.js';
import { initDb } from '../db.js';
import { runDailySync } from '../services/leagueService.js';

await initDb();

const targetDate = process.argv[2];
const force = process.argv.includes('--force');

runDailySync(targetDate, { force })
  .then((result) => {
    console.log(JSON.stringify(result, null, 2));
  })
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
