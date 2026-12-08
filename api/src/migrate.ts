import { openDb } from "./db.js";

const db = openDb();
const names = db.prepare("SELECT name FROM schema_migrations ORDER BY name").pluck().all();
console.log(`migrations applied: ${names.join(", ")}`);
db.close();
