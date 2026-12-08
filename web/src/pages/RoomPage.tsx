import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { type Booking, type Room, api, today } from "../api";
import { TimeSelect } from "../components/TimeSelect";

export function RoomPage() {
  const id = Number(useParams().id);
  const [room, setRoom] = useState<Room | null>(null);
  const [date, setDate] = useState(today());
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  const [repeat, setRepeat] = useState(1); // 1 = does not repeat; 2..8 = weekly for that many weeks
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
      if (repeat > 1) {
        const res = await api<{ seriesId: number; bookings: Booking[] }>("POST", "/bookings", { roomId: id, date, start, end, repeatWeeks: repeat });
        const dates = res.bookings.map((b) => b.date);
        setNotice(`Booked ${room?.name ?? "the room"} weekly for ${repeat} weeks (${dates[0]} to ${dates[dates.length - 1]}), ${start}–${end}.`);
      } else {
        await api("POST", "/bookings", { roomId: id, date, start, end });
        setNotice(`Booked ${room?.name ?? "the room"} on ${date} from ${start} to ${end}.`);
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
          <select id="repeat" value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
            <option value={1}>Does not repeat</option>
            {[2, 3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n} value={n}>
                Weekly, {n} weeks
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
