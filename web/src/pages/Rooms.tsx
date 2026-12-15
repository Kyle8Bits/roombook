import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TimeSelect } from "../components/TimeSelect";
import { closeTimes, halfHours, noLongerFit, shortLimit } from "../hours";

type Draft = { name: string; floor: string; capacity: string; opens: string; closes: string; maxMinutes: string };
/** A room as a save returns it, with how many of its upcoming bookings no longer fit. */
type Saved = Room & { notFitting: number };
const EMPTY: Draft = { name: "", floor: "", capacity: "", opens: "8:00", closes: "20:00", maxMinutes: "" };
const LIMITS = Array.from({ length: 24 }, (_, i) => (i + 1) * 30);
const limitText = (room: Room) => (room.maxMinutes === null ? "No limit" : `Up to ${shortLimit(room.maxMinutes)}`);

function RoomForm({ initial, submitLabel, onSave, onCancel }: { initial: Draft; submitLabel: string; onSave: (d: Draft) => Promise<void>; onCancel?: () => void }) {
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  function changeOpens(opens: string) {
    const closes = closeTimes(opens);
    setDraft({ ...draft, opens, closes: closes.includes(draft.closes) ? draft.closes : closes[0] });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await onSave(draft);
      setDraft(EMPTY);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the room.");
    }
  }
  return (
    <form className="row" onSubmit={submit}>
      <input aria-label="Room name" placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <input aria-label="Floor" placeholder="Floor" type="number" value={draft.floor} onChange={(e) => setDraft({ ...draft, floor: e.target.value })} />
      <input aria-label="Capacity" placeholder="Capacity" type="number" min={1} value={draft.capacity} onChange={(e) => setDraft({ ...draft, capacity: e.target.value })} />
      <TimeSelect id={`${id}-opens`} label="Opens" value={draft.opens} times={halfHours("8:00", "19:30")} onChange={changeOpens} />
      <TimeSelect id={`${id}-closes`} label="Closes" value={draft.closes} times={closeTimes(draft.opens)} onChange={(closes) => setDraft({ ...draft, closes })} />
      <label htmlFor={`${id}-limit`}>
        Longest booking
        <select id={`${id}-limit`} value={draft.maxMinutes} onChange={(e) => setDraft({ ...draft, maxMinutes: e.target.value })}>
          <option value="">No limit</option>
          {LIMITS.map((m) => (
            <option key={m} value={m}>
              {shortLimit(m)}
            </option>
          ))}
        </select>
      </label>
      <button type="submit">{submitLabel}</button>
      {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  );
}

const toBody = (d: Draft) => ({
  name: d.name,
  floor: Number(d.floor),
  capacity: Number(d.capacity),
  opens: d.opens,
  closes: d.closes,
  maxMinutes: d.maxMinutes ? Number(d.maxMinutes) : null,
});

export function Rooms() {
  const { user } = useAuth();
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const isAdmin = user?.role === "admin";

  const load = useCallback(() => {
    api<Room[]>("GET", "/rooms").then(setRooms).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function remove(room: Room) {
    if (!window.confirm(`Delete ${room.name} and all its bookings?`)) return;
    try {
      await api("DELETE", `/rooms/${room.id}`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the room.");
    }
  }

  return (
    <section>
      <h1>Rooms</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {saved &&
        (saved.notFitting > 0 ? (
          <p role="status" className="warn">
            {noLongerFit(saved.notFitting)} {saved.name}'s hours or longest booking.{" "}
            <Link to="/all-bookings?only=misfits">See them in All bookings</Link>
          </p>
        ) : (
          <p role="status" className="ok">Saved {saved.name}.</p>
        ))}
      {!rooms ? (
        <p className="muted">Loading rooms…</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Floor</th>
              <th>Capacity</th>
              <th>Hours</th>
              <th>Longest booking</th>
              {isAdmin && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) =>
              editing === room.id ? (
                <tr key={room.id}>
                  <td colSpan={6}>
                    <RoomForm
                      initial={{
                        name: room.name,
                        floor: String(room.floor),
                        capacity: String(room.capacity),
                        opens: room.opens,
                        closes: room.closes,
                        maxMinutes: room.maxMinutes === null ? "" : String(room.maxMinutes),
                      }}
                      submitLabel="Save"
                      onSave={async (d) => {
                        setSaved(null);
                        setSaved(await api<Saved>("PUT", `/rooms/${room.id}`, toBody(d)));
                        setEditing(null);
                        load();
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={room.id}>
                  <td><Link to={`/rooms/${room.id}`}>{room.name}</Link></td>
                  <td>{room.floor}</td>
                  <td>{room.capacity}</td>
                  <td>{room.opens}–{room.closes}</td>
                  <td>{limitText(room)}</td>
                  {isAdmin && (
                    <td>
                      <button type="button" onClick={() => setEditing(room.id)}>Edit</button>
                      <button type="button" onClick={() => remove(room)}>Delete</button>
                    </td>
                  )}
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
      {isAdmin && editing === null && (
        <>
          <h2>Add a room</h2>
          <RoomForm initial={EMPTY} submitLabel="Add room" onSave={async (d) => { setSaved(null); await api("POST", "/rooms", toBody(d)); load(); }} />
        </>
      )}
    </section>
  );
}
