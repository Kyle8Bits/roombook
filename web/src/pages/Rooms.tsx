import { type FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TimeSelect } from "../components/TimeSelect";

// The filters live in the address (?q=&minCapacity=&floor=&date=&start=&end=), so a reload or a shared link shows the same rooms.
const FILTERS = ["q", "minCapacity", "floor", "date", "start", "end"] as const;
type Filter = (typeof FILTERS)[number];
const FREE: Filter[] = ["date", "start", "end"];
const FREE_PART: Record<string, string> = { date: "a day", start: "a start time", end: "an end time" };

/** The parts of "free between" still to pick; empty when none or all three are set. */
function freeMissing(params: URLSearchParams): Filter[] {
  const missing = FREE.filter((k) => !params.get(k));
  return missing.length === FREE.length ? [] : missing;
}

/** The query for GET /rooms: the filled-in filters, with "free between" only once all three parts are set. */
function roomsQuery(params: URLSearchParams): string {
  const freeComplete = FREE.every((k) => params.get(k));
  const query = new URLSearchParams();
  for (const key of FILTERS) {
    const value = params.get(key);
    if (value && (freeComplete || !FREE.includes(key))) query.set(key, value);
  }
  return query.toString();
}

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

export function Rooms() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [allRooms, setAllRooms] = useState<Room[] | null>(null);
  const [matching, setMatching] = useState<Room[] | null>(null);
  const [updating, setUpdating] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const isAdmin = user?.role === "admin";
  const query = roomsQuery(params);
  const filtering = FILTERS.some((k) => params.get(k));
  const missing = freeMissing(params);
  const freeSet = FREE.every((k) => params.get(k));
  const rooms = query ? matching : allRooms;
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    api<Room[]>("GET", "/rooms").then(setAllRooms).catch((e) => setError(e.message));
  }, [version]);

  useEffect(() => {
    setLoadError("");
    if (!query) {
      setUpdating(false);
      return;
    }
    let cancelled = false; // a newer filter's answer wins over a slower, older one
    setUpdating(true);
    api<Room[]>("GET", `/rooms?${query}`)
      .then((r) => !cancelled && setMatching(r))
      .catch((e) => !cancelled && setLoadError(e.message))
      .finally(() => !cancelled && setUpdating(false));
    return () => {
      cancelled = true;
    };
  }, [query, version]);

  const value = (key: Filter) => params.get(key) ?? "";
  function clearFilters() {
    setEditing(null);
    setNotice("");
    setParams({});
  }
  function setFilter(key: Filter, v: string) {
    setEditing(null); // the row being edited may leave the list
    setNotice("");
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v) next.set(key, v);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setNotice("Link copied. Anyone who opens it sees these filters.");
    } catch {
      setError("Could not copy the link. Copy the address from the browser instead.");
    }
  }

  // The floors that have rooms, plus one from a shared link that may have none left.
  const floors = new Set((allRooms ?? []).map((r) => r.floor));
  const chosenFloor = Number.parseInt(value("floor"), 10);
  if (!Number.isNaN(chosenFloor)) floors.add(chosenFloor);

  async function remove(room: Room) {
    if (!window.confirm(`Delete ${room.name} and all its bookings?`)) return;
    try {
      await api("DELETE", `/rooms/${room.id}`);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the room.");
    }
  }

  return (
    <section>
      <h1>Rooms</h1>
      <form className="filters" role="search" aria-label="Find a room" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="filter-q">
          Search by name
          <input id="filter-q" type="search" value={value("q")} onChange={(e) => setFilter("q", e.target.value)} />
        </label>
        <label htmlFor="filter-capacity">
          Seats (at least)
          <input id="filter-capacity" type="number" min={1} value={value("minCapacity")} onChange={(e) => setFilter("minCapacity", e.target.value)} />
        </label>
        <label htmlFor="filter-floor">
          Floor
          <select id="filter-floor" value={value("floor")} onChange={(e) => setFilter("floor", e.target.value)}>
            <option value="">Any floor</option>
            {[...floors].sort((a, b) => a - b).map((f) => (
              <option key={f} value={String(f)}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Free between</legend>
          <label htmlFor="filter-date">
            Day
            <input id="filter-date" type="date" value={value("date")} onChange={(e) => setFilter("date", e.target.value)} />
          </label>
          <TimeSelect id="filter-start" label="From" blank="—" value={value("start")} onChange={(v) => setFilter("start", v)} />
          <TimeSelect id="filter-end" label="To" blank="—" value={value("end")} onChange={(v) => setFilter("end", v)} />
        </fieldset>
      </form>
      {missing.length > 0 && <p className="muted">To see free rooms, also pick {missing.map((k) => FREE_PART[k]).join(" and ")}.</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
      {loadError ? (
        <div className="empty">
          <p role="alert" className="error">{loadError}</p>
          {filtering && <button type="button" onClick={clearFilters}>Clear filters</button>}
        </div>
      ) : !rooms || !allRooms ? (
        <p className="muted">Loading rooms…</p>
      ) : rooms.length === 0 ? (
        filtering ? (
          <div className="empty">
            <p>No rooms match these filters.</p>
            <button type="button" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <p className="empty">No rooms yet. {isAdmin ? "Add one below." : "Ask an admin to add one."}</p>
        )
      ) : (
        <>
          {filtering && (
            <div className="row">
              <p className="muted" aria-live="polite">
                {updating
                  ? "Updating…"
                  : `${rooms.length} of ${allRooms.length} rooms${freeSet ? ` free on ${value("date")}, ${value("start")}–${value("end")}` : ""}`}
              </p>
              <button type="button" onClick={copyLink}>Copy link</button>
            </div>
          )}
          <table aria-busy={updating}>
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
