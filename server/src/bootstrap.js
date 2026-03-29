import { ensureSeeded, initDb } from './db.js';

let bootstrapPromise = null;

export function ensureAppReady() {
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      await initDb();
      await ensureSeeded();
    })();
  }

  return bootstrapPromise;
}
