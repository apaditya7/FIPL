import '../loadEnv.js';
import { initDb, seedDbFromConfig } from '../db.js';

initDb();
seedDbFromConfig();

console.log('Database seeded from config/users.json');
