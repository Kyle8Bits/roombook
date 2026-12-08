import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TIMES, TimeSelect } from "../components/TimeSelect";

type Draft = { name: string; floor: string; capacity: string };
const EMPTY: Draft = { name: "", floor: "", capacity: "" };

function RoomForm({ initial, submitLabel, onSave, onCancel }: { initial: Draft; submitLabel: string; onSave: (d: Draft) => Promise<void>; onCancel?: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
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
      <button type="submit">{submitLabel}</button>
      {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  );
}

const toBody = (d: Draft) => ({ name: d.name, floor: Number(d.floor), capacity: Number(d.capacity) });

// Read a URL param only when it's a value the controls can produce, so a hand-edited link never crashes the page.
const intOrEmpty = (v: string | null) => (v && /^-?\d+$/.test(v) ? v : ""); // any whole number (floor)
const posIntOrEmpty = (v: string | null) => (v && /^\d+$/.test(v) && Number(v) >= 1 ? v : ""); // >= 1 (capacity)
const timeOrEmpty = (v: string | null) => (v && TIMES.includes(v) ? v : "");
function isCalendarDate(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, da));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === da;
}
const dateOrEmpty = (v: string | null) => (v && isCalendarDate(v) ? v : "");

export function Rooms() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [params, setParams] = useSearchParams();
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // The filters live in the URL, so a reload or a shared link reproduces the same result.
  const name = params.get("name") ?? "";
  const minCapacity = posIntOrEmpty(params.get("minCapacity"));
  const floor = intOrEmpty(params.get("floor"));
  const date = dateOrEmpty(params.get("date"));
  const start = timeOrEmpty(params.get("start"));
  const end = timeOrEmpty(params.get("end"));
  // "Free between" applies only once the date and an ordered start/end are all chosen.
  const freeReady = Boolean(date && start && end && TIMES.indexOf(end) > TIMES.indexOf(start));
  const hasFilters = Boolean(name || minCapacity || floor || date || start || end);

  const setParam = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(params);
      if (value.trim()) next.set(key, value);
      else next.delete(key);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  const clearFilters = useCallback(() => setParams(new URLSearchParams(), { replace: true }), [setParams]);

  // Only valid values reach the API, and the free-between triple only when it is complete and ordered.
  const q = new URLSearchParams();
  if (name.trim()) q.set("name", name.trim());
  if (minCapacity) q.set("minCapacity", minCapacity);
  if (floor) q.set("floor", floor);
  if (freeReady) {
    q.set("date", date);
    q.set("start", start);
    q.set("end", end);
  }
  const query = q.toString();

  useEffect(() => {
    let cancelled = false;
    const run = () =>
      api<Room[]>("GET", query ? `/rooms?${query}` : "/rooms")
        .then((r) => {
          if (!cancelled) {
            setRooms(r);
            setError("");
          }
        })
        .catch((e) => {
          if (!cancelled) {
            setError(e instanceof Error ? e.message : "Could not load rooms.");
            setRooms([]);
          }
        });
    const t = setTimeout(run, 200); // coalesce fast typing into one request
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, reloadKey]);

  const reload = () => setReloadKey((k) => k + 1);

  async function remove(room: Room) {
    if (!window.confirm(`Delete ${room.name} and all its bookings?`)) return;
    try {
      await api("DELETE", `/rooms/${room.id}`);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the room.");
    }
  }

  const freeHint = freeReady
    ? ""
    : date && start && end
      ? "The end time must be after the start time."
      : date || start || end
        ? "Pick a date, a start and an end time to show only free rooms."
        : "";
  // Spell out what the list is showing, so an active "free between" filter is visible even when the list looks unchanged.
  const resultCount = `${rooms?.length ?? 0} ${rooms?.length === 1 ? "room" : "rooms"}${freeReady ? ` free on ${date}, ${start}–${end}` : ""}`;
  const clearButton = <button type="button" onClick={clearFilters}>Clear filters</button>;

  return (
    <section>
      <h1>Rooms</h1>

      <fieldset className="filters">
        <legend>Find a room</legend>
        <div className="row">
          <label htmlFor="f-name">
            Search by name
            <input id="f-name" type="search" value={name} placeholder="e.g. Focus" onChange={(e) => setParam("name", e.target.value)} />
          </label>
          <label htmlFor="f-cap">
            Min capacity
            <input id="f-cap" type="number" min={1} value={minCapacity} placeholder="Any" onChange={(e) => setParam("minCapacity", e.target.value)} />
          </label>
          <label htmlFor="f-floor">
            Floor
            <input id="f-floor" type="number" value={floor} placeholder="Any" onChange={(e) => setParam("floor", e.target.value)} />
          </label>
        </div>
        <fieldset className="free">
          <legend>Free between</legend>
          <div className="row">
            <label htmlFor="f-date">
              Date
              <input id="f-date" type="date" value={date} onChange={(e) => setParam("date", e.target.value)} />
            </label>
            <TimeSelect id="f-start" label="Start" value={start} emptyLabel="Any" onChange={(v) => setParam("start", v)} />
            <TimeSelect id="f-end" label="End" value={end} emptyLabel="Any" onChange={(v) => setParam("end", v)} />
          </div>
          {freeHint && <p className="muted">{freeHint}</p>}
        </fieldset>
      </fieldset>

      {error ? (
        <div className="empty">
          <p role="alert" className="error">{error}</p>
          {hasFilters && clearButton}
        </div>
      ) : !rooms ? (
        <p className="muted">Loading rooms…</p>
      ) : rooms.length === 0 ? (
        <div className="empty">
          {hasFilters ? (
            <>
              <p role="status">No rooms match your filters.</p>
              {clearButton}
            </>
          ) : (
            <p role="status">No rooms yet.{isAdmin ? " Add one below." : ""}</p>
          )}
        </div>
      ) : (
        <>
          <div className="row">
            <p role="status" aria-live="polite" className="muted">{resultCount}</p>
            {hasFilters && clearButton}
          </div>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Floor</th>
                <th>Capacity</th>
                {isAdmin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rooms.map((room) =>
                editing === room.id ? (
                  <tr key={room.id}>
                    <td colSpan={4}>
                      <RoomForm
                        initial={{ name: room.name, floor: String(room.floor), capacity: String(room.capacity) }}
                        submitLabel="Save"
                        onSave={async (d) => {
                          await api("PUT", `/rooms/${room.id}`, toBody(d));
                          setEditing(null);
                          reload();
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
        </>
      )}

      {isAdmin && (
        <>
          <h2>Add a room</h2>
          <RoomForm initial={EMPTY} submitLabel="Add room" onSave={async (d) => { await api("POST", "/rooms", toBody(d)); reload(); }} />
        </>
      )}
    </section>
  );
}
