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
- A room can't be booked twice at the same time. Touching bookings are fine: 10:00–11:00 and 11:00–12:00.
- A booking can repeat every week for 2 to 8 weeks. If any of those weeks clashes, nothing is booked and the answer names every clashing date.
- A weekly repeat shows as one item; its owner or an admin can cancel one date or all of them.
- Members cancel only their own bookings; admins can cancel any. Cancelling your own booking removes it; when an admin cancels someone else's, the room is free again and the booking stays in its owner's list marked "Cancelled by an admin".
- Only admins add, edit or delete rooms.
- The API enforces every rule; the web app only offers what the API accepts.
