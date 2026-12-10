import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TimeSelect } from "../components/TimeSelect";
import { DAY_TIMES, duration, rulesText } from "../times";

/** maxMinutes is "" for no limit. */
type Draft = { name: string; floor: string; capacity: string; opens: string; closes: string; maxMinutes: string };
const EMPTY: Draft = { name: "", floor: "", capacity: "", opens: DAY_TIMES[0], closes: DAY_TIMES[DAY_TIMES.length - 1], maxMinutes: "" };
/** Every half-hour length up to the whole day. */
const LIMITS = Array.from({ length: DAY_TIMES.length - 1 }, (_, i) => (i + 1) * 30);

function RoomForm({ initial, submitLabel, onSave, onCancel }: { initial: Draft; submitLabel: string; onSave: (d: Draft) => Promise<void>; onCancel?: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const id = useId();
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
      <label htmlFor={`${id}name`}>
        Room name
        <input id={`${id}name`} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <label htmlFor={`${id}floor`}>
        Floor
        <input id={`${id}floor`} type="number" value={draft.floor} onChange={(e) => setDraft({ ...draft, floor: e.target.value })} />
      </label>
      <label htmlFor={`${id}capacity`}>
        Capacity
        <input id={`${id}capacity`} type="number" min={1} value={draft.capacity} onChange={(e) => setDraft({ ...draft, capacity: e.target.value })} />
      </label>
      <TimeSelect id={`${id}opens`} label="Opens" value={draft.opens} options={DAY_TIMES} onChange={(opens) => setDraft({ ...draft, opens })} />
      <TimeSelect id={`${id}closes`} label="Closes" value={draft.closes} options={DAY_TIMES} onChange={(closes) => setDraft({ ...draft, closes })} />
      <label htmlFor={`${id}max`}>
        Longest booking
        <select id={`${id}max`} value={draft.maxMinutes} onChange={(e) => setDraft({ ...draft, maxMinutes: e.target.value })}>
          <option value="">No limit</option>
          {LIMITS.map((m) => (
            <option key={m} value={m}>
              {duration(m)}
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
              {isAdmin && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) =>
              editing === room.id ? (
                <tr key={room.id}>
                  <td colSpan={5}>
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
                        await api("PUT", `/rooms/${room.id}`, toBody(d));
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
                  <td>{rulesText(room)}</td>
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
      {isAdmin && (
        <>
          <h2>Add a room</h2>
          <RoomForm initial={EMPTY} submitLabel="Add room" onSave={async (d) => { await api("POST", "/rooms", toBody(d)); load(); }} />
        </>
      )}
    </section>
  );
}
