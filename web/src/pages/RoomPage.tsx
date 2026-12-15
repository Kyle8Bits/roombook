import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { type Booking, type Room, api, today } from "../api";
import { TimeSelect } from "../components/TimeSelect";
import { endTimes, fitEnd, fromMinutes, longLimit, startTimes, toMinutes } from "../hours";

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
    api<Room>("GET", `/rooms/${id}`)
      .then((r) => {
        const s = startTimes(r).includes("10:00") ? "10:00" : r.opens;
        setRoom(r);
        setStart(s);
        setEnd(fitEnd(endTimes(r, s), fromMinutes(toMinutes(s) + 60)));
      })
      .catch((e) => setError(e.message));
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
      await api("POST", "/bookings", { roomId: id, date, start, end });
      setNotice(`Booked ${room?.name ?? "the room"} on ${date} from ${start} to ${end}.`);
      loadDay();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not book the room.");
    }
  }

  if (!room) return error ? <p role="alert" className="error">{error}</p> : <p className="muted">Loading…</p>;

  const changeStart = (value: string) => {
    setStart(value);
    setEnd(fitEnd(endTimes(room, value), end));
  };

  return (
    <section>
      <p><Link to="/rooms">← All rooms</Link></p>
      <h1>{room.name}</h1>
      <p className="muted">Floor {room.floor} · {room.capacity} people</p>
      <p>
        Open {room.opens}–{room.closes}
        {room.maxMinutes !== null && ` · up to ${longLimit(room.maxMinutes)} per booking`}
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
        <TimeSelect id="start" label="Start" value={start} times={startTimes(room)} onChange={changeStart} />
        <TimeSelect id="end" label="End" value={end} times={endTimes(room, start)} onChange={setEnd} />
        <button type="submit">Book</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
    </section>
  );
}
