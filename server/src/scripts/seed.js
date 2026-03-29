import '../loadEnv.js';
import { initDb, seedDbFromConfig } from '../db.js';

await initDb();
await seedDbFromConfig();

console.log('Database seeded from config/users.json');
