import cron from 'node-cron';
import { ensureTodayCaptainsLocked, refreshTodayMatch, runDailySync } from './leagueService.js';

export function startScheduler() {
  cron.schedule('0 8 * * *', async () => {
    try {
      await refreshTodayMatch();
    } catch (error) {
      console.error('Today fixture refresh job failed:', error.message);
    }
  }, { timezone: 'Asia/Singapore' });

  cron.schedule('0 18 * * *', async () => {
    try {
      await ensureTodayCaptainsLocked();
    } catch (error) {
      console.error('Captain lock job failed:', error.message);
    }
  }, { timezone: 'Asia/Kolkata' });

  cron.schedule('0 6 * * *', async () => {
    try {
      await runDailySync();
    } catch (error) {
      console.error('Daily sync job failed:', error.message);
    }
  }, { timezone: 'Asia/Singapore' });
}
