import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TimeSelect } from "../components/TimeSelect";
import { LENGTHS, TIMES, duration, toMinutes } from "../hours";

// maxMinutes "" means no limit.
type Draft = { name: string; floor: string; capacity: string; openTime: string; closeTime: string; maxMinutes: string };
/** Closing times a room opening at `open` can have: any later half hour. */
const closingTimes = (open: string) => TIMES.filter((t) => toMinutes(t) > toMinutes(open));

const EMPTY: Draft = { name: "", floor: "", capacity: "", openTime: "8:00", closeTime: "20:00", maxMinutes: "" };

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
      <input aria-label="Room name" placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <input aria-label="Floor" placeholder="Floor" type="number" value={draft.floor} onChange={(e) => setDraft({ ...draft, floor: e.target.value })} />
      <input aria-label="Capacity" placeholder="Capacity" type="number" min={1} value={draft.capacity} onChange={(e) => setDraft({ ...draft, capacity: e.target.value })} />
      <TimeSelect
        id={`${id}-opens`}
        label="Opens"
        value={draft.openTime}
        options={TIMES.slice(0, -1)}
        onChange={(t) => setDraft({ ...draft, openTime: t, closeTime: closingTimes(t).includes(draft.closeTime) ? draft.closeTime : closingTimes(t)[0] })}
      />
      <TimeSelect id={`${id}-closes`} label="Closes" value={draft.closeTime} options={closingTimes(draft.openTime)} onChange={(t) => setDraft({ ...draft, closeTime: t })} />
      <label htmlFor={`${id}-longest`}>
        Longest booking
        <select id={`${id}-longest`} value={draft.maxMinutes} onChange={(e) => setDraft({ ...draft, maxMinutes: e.target.value })}>
          <option value="">No limit</option>
          {LENGTHS.map((m) => (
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
  openTime: d.openTime,
  closeTime: d.closeTime,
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
                        openTime: room.openTime,
                        closeTime: room.closeTime,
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
                  <td>{room.openTime}–{room.closeTime}</td>
                  <td>{room.maxMinutes === null ? "No limit" : duration(room.maxMinutes)}</td>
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
