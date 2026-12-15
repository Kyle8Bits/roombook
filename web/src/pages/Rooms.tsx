import { type FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, type Room, api } from "../api";
import { useAuth } from "../auth";
import { TimeSelect } from "../components/TimeSelect";

// The filters live in the address (same names as the API's query), so a reload or a shared link shows the same rooms.
const SLOT = ["date", "start", "end"] as const;
const FILTERS = ["name", "minCapacity", "floor", ...SLOT] as const;
type Filter = (typeof FILTERS)[number];
export type Slot = Record<(typeof SLOT)[number], string>;

/** The free slot in the address, once its date, start and end are all set. */
/** A filter's value in the address; all but the name (which is typed with spaces) are trimmed. */
function read(params: URLSearchParams, key: Filter): string {
  const value = params.get(key) ?? "";
  return key === "name" ? value : value.trim();
}

function slotOf(params: URLSearchParams): Slot | null {
  const [date, start, end] = SLOT.map((k) => read(params, k));
  return date && start && end ? { date, start, end } : null;
}

/** The API query for the filters in the address; an incomplete free slot is left out. */
function roomQuery(params: URLSearchParams): string {
  const query = new URLSearchParams();
  const slot = slotOf(params);
  for (const key of FILTERS) {
    const value = read(params, key).trim();
    if (value && (slot || !(SLOT as readonly string[]).includes(key))) query.set(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** What the list is filtered by, in words: "for 6+ people, free on 2030-01-07 14:00–15:00". */
function filterWords(params: URLSearchParams): string {
  const slot = slotOf(params);
  const name = read(params, "name").trim();
  const minCapacity = read(params, "minCapacity");
  const floor = read(params, "floor");
  return [
    name && `named “${name}”`,
    minCapacity && `for ${minCapacity}+ people`,
    floor && `on floor ${floor}`,
    slot && `free on ${slot.date} ${slot.start}–${slot.end}`,
  ]
    .filter(Boolean)
    .join(", ");
}

function RoomFilters({ params, floors, onChange }: { params: URLSearchParams; floors: number[]; onChange: (key: Filter, value: string) => void }) {
  const value = (key: Filter) => read(params, key);
  const slotParts = SLOT.filter((k) => value(k)).length;
  // A floor from a link that no room has any more still shows, so the field matches what is applied.
  const floorChoices = value("floor") && !floors.map(String).includes(value("floor")) ? [...floors.map(String), value("floor")] : floors.map(String);
  return (
    <form role="search" aria-label="Find a room" onSubmit={(e) => e.preventDefault()}>
      <div className="row">
        <label>
          Search by name
          <input type="search" value={value("name")} onChange={(e) => onChange("name", e.target.value)} />
        </label>
        <label>
          Number of people
          <input type="number" min={1} value={value("minCapacity")} onChange={(e) => onChange("minCapacity", e.target.value)} />
        </label>
        <label>
          Floor
          <select value={value("floor")} onChange={(e) => onChange("floor", e.target.value)}>
            <option value="">Any floor</option>
            {floorChoices.map((f) => (
              <option key={f} value={f}>
                Floor {f}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="row">
        <legend>Free between</legend>
        <label>
          Date
          <input type="date" value={value("date")} onChange={(e) => onChange("date", e.target.value)} />
        </label>
        <TimeSelect id="free-start" label="From" placeholder="—" value={value("start")} onChange={(v) => onChange("start", v)} />
        <TimeSelect id="free-end" label="To" placeholder="—" value={value("end")} onChange={(v) => onChange("end", v)} />
      </fieldset>
      {slotParts > 0 && slotParts < 3 && <p className="muted">Choose a date, a start and an end time to see only the rooms that are free then.</p>}
    </form>
  );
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

/** The server's message, or a plain one when the server couldn't be reached. */
const loadError = (e: unknown) => (e instanceof ApiError ? e.message : "Could not reach Roombook. Check your connection and reload the page.");

const toBody = (d: Draft) => ({ name: d.name, floor: Number(d.floor), capacity: Number(d.capacity) });

export function Rooms() {
  const { user } = useAuth();
  // The rooms last fetched, with the query they answer: while a newer query loads they show as "updating".
  const [result, setResult] = useState<{ query: string; rooms: Room[] } | null>(null);
  const [error, setError] = useState("");
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [copied, setCopied] = useState("");
  // Bumped after a save or delete; each fetch below is cancelled when its inputs change, so a late answer never wins.
  const [version, setVersion] = useState(0);
  const [params, setParams] = useSearchParams();
  const isAdmin = user?.role === "admin";
  const query = roomQuery(params);
  const rooms = result?.rooms ?? null;
  const updating = result !== null && result.query !== query;
  const floors = [...new Set(allRooms.map((r) => r.floor))].sort((a, b) => a - b);
  const reload = () => setVersion((v) => v + 1);

  // All rooms: the floor choices and the total.
  useEffect(() => {
    let current = true;
    api<Room[]>("GET", "/rooms")
      .then((all) => current && setAllRooms(all))
      .catch((e) => current && setError(loadError(e)));
    return () => {
      current = false;
    };
  }, [version]);

  useEffect(() => {
    let current = true;
    setError("");
    api<Room[]>("GET", `/rooms${query}`)
      .then((r) => current && setResult({ query, rooms: r }))
      .catch((e) => {
        if (!current) return;
        setResult(null);
        setError(loadError(e));
      });
    return () => {
      current = false;
    };
  }, [query, version]);

  function setFilter(key: Filter, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setCopied("");
  }
  const clearFilters = () => setParams(new URLSearchParams(), { replace: true });
  function copyLink() {
    // Without a Clipboard API (a plain-http address) writeText is missing; the fallback message covers it.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(window.location.href))
      .then(() => setCopied("Link copied. Anyone who opens it sees these rooms."))
      .catch(() => setCopied("Copy the address from the address bar to share these rooms."));
  }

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
      <RoomFilters params={params} floors={floors} onChange={setFilter} />
      {error && (
        <div className="row">
          <p role="alert" className="error">{error}</p>
          {query && <button type="button" onClick={clearFilters}>Clear filters</button>}
        </div>
      )}
      {updating && <p className="muted" role="status">Updating the list…</p>}
      {query && !error && !updating && rooms && rooms.length > 0 && (
        <div className="row">
          <button type="button" onClick={copyLink}>Copy link</button>
          {copied && <span role="status" className="muted">{copied}</span>}
        </div>
      )}
      {error ? null : !rooms ? (
        <p className="muted">Loading rooms…</p>
      ) : rooms.length === 0 ? (
        updating ? null : query ? (
          <div className="card empty" role="status">
            <p><strong>No rooms match these filters.</strong></p>
            <p className="muted">Try another name, fewer people, another floor or another time, or start again.</p>
            <button type="button" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <p className="muted">No rooms yet.{isAdmin && " Add the first one below."}</p>
        )
      ) : (
        <table aria-describedby="room-count">
          <caption id="room-count" className="muted" aria-live="polite">
            {updating ? "Updating the list…" : query ? `${rooms.length} of ${allRooms.length} rooms ${filterWords(params)}` : `${rooms.length} rooms`}
          </caption>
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
                  <td><Link to={`/rooms/${room.id}`} state={{ back: `/rooms?${params}`, slot: slotOf(params) }}>{room.name}</Link></td>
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
