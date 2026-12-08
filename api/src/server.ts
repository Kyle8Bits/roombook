import { buildApp } from "./app.js";
import { openDb } from "./db.js";

const port = Number(process.env.API_PORT ?? 3001);
const app = buildApp(openDb());

app
  .listen({ port, host: "127.0.0.1" })
  .then(() => console.log(`roombook api on http://localhost:${port}`))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
