# Roombook

Book meeting rooms by the half hour. Two roles: **members** book rooms and cancel their own bookings; **admins** also manage rooms and can cancel any booking.

- `api/`: Node 20, TypeScript, Fastify, SQLite (better-sqlite3). Migrations in `api/migrations/` are applied in order at start.
- `web/`: Vite + React + TypeScript. In development, Vite proxies `/api` to the API.

## Run it

```
npm install
export API_PORT=3001 WEB_PORT=5173 DB_PATH=$PWD/roombook.db SESSION_SECRET=change-me
npm run migrate -w api            # creates the database and the 4 starting rooms
npm run create-users -w api       # prints the local logins as JSON (new random passwords each run)
npm run dev -w api                # http://localhost:$API_PORT/api/health
npm run dev -w web                # http://localhost:$WEB_PORT
```

The local users are `admin@test.local`, `member@test.local` and `member2@test.local`.

## Check it

```
npm test            # API tests (vitest, in-memory database)
npm run typecheck   # api and web
npm run build       # web production build
```

## Rules

- Bookings are between 8:00 and 20:00, in half-hour steps, and must end after they start.
- Each room has its own opening hours inside 8:00–20:00 and, optionally, a longest booking; admins set them with the room. Bookings must fit both (admins' too). Existing bookings stay when the hours change; All bookings marks those now outside the room's hours.
- A room can't be booked twice at the same time. Touching bookings are fine: 10:00–11:00 and 11:00–12:00.
- Members cancel only their own bookings; admins can cancel any. Only admins add, edit or delete rooms.
- The API enforces every rule; the web app only offers what the API accepts.
