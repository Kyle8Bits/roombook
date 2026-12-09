import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { type Booking, type Room, api, today } from "../api";
import { TimeSelect } from "../components/TimeSelect";

/** A weekly series runs for 2 to 8 weeks, counting the first; the API refuses anything else. */
const WEEKS = [2, 3, 4, 5, 6, 7, 8];

export function RoomPage() {
  const id = Number(useParams().id);
  const [room, setRoom] = useState<Room | null>(null);
  const [date, setDate] = useState(today());
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [weeks, setWeeks] = useState(4);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Room>("GET", `/rooms/${id}`).then(setRoom).catch((e) => setError(e.message));
  }, [id]);

  const loadDay = useCallback(() => {
    setBookings(null);
    api<Booking[]>("GET", `/rooms/${id}/bookings?date=${date}`).then(setBookings).catch((e) => setError(e.message));
  }, [id, date]);
  useEffect(loadDay, [loadDay]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const booked = await api<Booking | { bookings: Booking[] }>("POST", "/bookings", {
        roomId: id, date, start, end, ...(repeat && { repeatWeeks: weeks }),
      });
      const name = room?.name ?? "the room";
      setNotice(
        "bookings" in booked
          ? `Booked ${name} from ${start} to ${end} every week on ${booked.bookings.map((b) => b.date).join(", ")}.`
          : `Booked ${name} on ${date} from ${start} to ${end}.`,
      );
      loadDay();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not book the room.");
    } finally {
      setBusy(false);
    }
  }

  if (!room) return error ? <p role="alert" className="error">{error}</p> : <p className="muted">Loading…</p>;

  return (
    <section>
      <p><Link to="/rooms">← All rooms</Link></p>
      <h1>{room.name}</h1>
      <p className="muted">Floor {room.floor} · {room.capacity} people</p>

      <label htmlFor="day">
        Day
        <input id="day" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>

      <h2>Bookings on {date}</h2>
      {!bookings ? (
        <p className="muted">Loading bookings…</p>
      ) : bookings.length === 0 ? (
        <p className="muted">No bookings yet on this day.</p>
      ) : (
        <ul>
          {bookings.map((b) => (
            <li key={b.id}>{b.start}–{b.end} · {b.userName}</li>
          ))}
        </ul>
      )}

      <h2>Book this room</h2>
      <form className="row" onSubmit={submit}>
        <TimeSelect id="start" label="Start" value={start} onChange={setStart} />
        <TimeSelect id="end" label="End" value={end} onChange={setEnd} />
        <label htmlFor="repeat" className="check">
          <input id="repeat" type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
          Repeat weekly
        </label>
        {repeat && (
          <label htmlFor="weeks">
            How many weeks
            <select id="weeks" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
              {WEEKS.map((n) => (
                <option key={n} value={n}>
                  {n} weeks
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" disabled={busy}>{repeat ? `Book ${weeks} weeks` : "Book"}</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
    </section>
  );
}
