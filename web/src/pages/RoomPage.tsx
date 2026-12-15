import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { type Booking, type Room, api, today } from "../api";
import { TimeSelect, addMinutes, formatLength, timesBetween, toMinutes, toTime } from "../components/TimeSelect";

/** The start and end times the room allows; a chosen time the room doesn't allow falls back to an allowed one. */
function allowedTimes(room: Room, chosenStart: string, chosenEnd: string) {
  const starts = timesBetween(room.opens, addMinutes(room.closes, -30));
  const start = starts.includes(chosenStart) ? chosenStart : starts[0];
  const closes = toMinutes(room.closes);
  const latest = room.maxMinutes === null ? closes : Math.min(closes, toMinutes(start) + room.maxMinutes);
  const ends = timesBetween(addMinutes(start, 30), toTime(latest));
  const end = ends.includes(chosenEnd) ? chosenEnd : ends[Math.min(1, ends.length - 1)];
  return { starts, start, ends, end };
}

export function RoomPage() {
  const id = Number(useParams().id);
  const [room, setRoom] = useState<Room | null>(null);
  const [date, setDate] = useState(today());
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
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

  if (!room) return error ? <p role="alert" className="error">{error}</p> : <p className="muted">Loading…</p>;

  const times = allowedTimes(room, start, end);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const { start, end } = times;
    setError("");
    setNotice("");
    try {
      await api("POST", "/bookings", { roomId: id, date, start, end });
      setNotice(`Booked ${room?.name ?? "the room"} on ${date} from ${start} to ${end}.`);
      loadDay();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not book the room.");
    }
  }

  return (
    <section>
      <p><Link to="/rooms">← All rooms</Link></p>
      <h1>{room.name}</h1>
      <p className="muted">Floor {room.floor} · {room.capacity} people</p>
      <p>
        Open {room.opens}–{room.closes}
        {room.maxMinutes !== null && ` · at most ${formatLength(room.maxMinutes)} per booking`}
      </p>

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
        <TimeSelect id="start" label="Start" value={times.start} onChange={setStart} options={times.starts} />
        <TimeSelect id="end" label="End" value={times.end} onChange={setEnd} options={times.ends} />
        <button type="submit">Book</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
    </section>
  );
}
