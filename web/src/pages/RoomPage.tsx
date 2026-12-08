import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { type Booking, type Room, api, today } from "../api";
import { TimeSelect } from "../components/TimeSelect";

// The API accepts a weekly repeat of MIN_WEEKS..MAX_WEEKS occurrences; the form mirrors that range.
const MIN_WEEKS = 2;
const MAX_WEEKS = 8;

export function RoomPage() {
  const id = Number(useParams().id);
  const [room, setRoom] = useState<Room | null>(null);
  const [date, setDate] = useState(today());
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  // "0" means a single booking; "2".."8" repeats weekly for that many weeks.
  const [repeat, setRepeat] = useState("0");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
    try {
      const weeks = Number(repeat);
      const repeating = weeks >= MIN_WEEKS;
      const body = repeating ? { roomId: id, date, start, end, repeatWeeks: weeks } : { roomId: id, date, start, end };
      await api("POST", "/bookings", body);
      const where = room?.name ?? "the room";
      if (repeating) {
        const last = new Date(Date.parse(`${date}T00:00:00Z`) + (weeks - 1) * 7 * 86_400_000).toISOString().slice(0, 10);
        setNotice(`Booked ${where} weekly for ${weeks} weeks: ${date} to ${last}, ${start} to ${end}.`);
      } else {
        setNotice(`Booked ${where} on ${date} from ${start} to ${end}.`);
      }
      loadDay();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not book the room.");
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
        <label htmlFor="repeat">
          Repeat
          <select id="repeat" value={repeat} onChange={(e) => setRepeat(e.target.value)}>
            <option value="0">Don't repeat</option>
            {Array.from({ length: MAX_WEEKS - MIN_WEEKS + 1 }, (_, i) => MIN_WEEKS + i).map((w) => (
              <option key={w} value={String(w)}>
                Weekly for {w} weeks
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Book</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
    </section>
  );
}
