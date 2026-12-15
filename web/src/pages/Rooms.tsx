import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TimeSelect } from "../components/TimeSelect";

// The filters live in the address (same names as the API's query), so a reload or a shared link shows the same rooms.
const FILTERS = ["name", "minCapacity", "floor", "date", "start", "end"] as const;
type Filter = (typeof FILTERS)[number];

/** The API query for the filters in the address; the free slot counts only once its date, start and end are all set. */
function roomQuery(params: URLSearchParams): string {
  const query = new URLSearchParams();
  const slotComplete = params.get("date") && params.get("start") && params.get("end");
  for (const key of FILTERS) {
    const value = params.get(key)?.trim();
    if (value && (slotComplete || !["date", "start", "end"].includes(key))) query.set(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

function RoomFilters({ params, floors, onChange }: { params: URLSearchParams; floors: number[]; onChange: (key: Filter, value: string) => void }) {
  const value = (key: Filter) => params.get(key) ?? "";
  const slotParts = [value("date"), value("start"), value("end")].filter(Boolean).length;
  return (
    <form role="search" aria-label="Find a room" onSubmit={(e) => e.preventDefault()}>
      <div className="row">
        <label>
          Search by name
          <input type="search" value={value("name")} onChange={(e) => onChange("name", e.target.value)} />
        </label>
        <label>
          Minimum capacity
          <input type="number" min={1} value={value("minCapacity")} onChange={(e) => onChange("minCapacity", e.target.value)} />
        </label>
        <label>
          Floor
          <select value={value("floor")} onChange={(e) => onChange("floor", e.target.value)}>
            <option value="">Any floor</option>
            {floors.map((f) => (
              <option key={f} value={String(f)}>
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

const toBody = (d: Draft) => ({ name: d.name, floor: Number(d.floor), capacity: Number(d.capacity) });

export function Rooms() {
  const { user } = useAuth();
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [error, setError] = useState("");
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const isAdmin = user?.role === "admin";
  const query = roomQuery(params);
  const floors = [...new Set(allRooms.map((r) => r.floor))].sort((a, b) => a - b);

  // All rooms give the floor choices and the total; with filters set, a second call gets the matching ones.
  const load = useCallback(() => {
    let current = true;
    const fail = (e: Error) => {
      if (!current) return;
      setRooms(null);
      setError(e.message);
    };
    setError("");
    api<Room[]>("GET", "/rooms")
      .then((all) => {
        if (!current) return;
        setAllRooms(all);
        if (!query) setRooms(all);
      })
      .catch(fail);
    if (query) api<Room[]>("GET", `/rooms${query}`).then((r) => current && setRooms(r)).catch(fail);
    return () => {
      current = false;
    };
  }, [query]);
  useEffect(load, [load]);

  function setFilter(key: Filter, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  const clearFilters = () => setParams(new URLSearchParams(), { replace: true });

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
      <RoomFilters params={params} floors={floors} onChange={setFilter} />
      {error && (
        <div className="row">
          <p role="alert" className="error">{error}</p>
          {query && <button type="button" onClick={clearFilters}>Clear filters</button>}
        </div>
      )}
      {error ? null : !rooms ? (
        <p className="muted">Loading rooms…</p>
      ) : rooms.length === 0 ? (
        query ? (
          <div className="card empty">
            <p><strong>No rooms match these filters.</strong></p>
            <p className="muted">Try a smaller capacity, another floor or another time, or start again.</p>
            <button type="button" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <p className="muted">No rooms yet.{isAdmin && " Add the first one below."}</p>
        )
      ) : (
        <table aria-describedby="room-count">
          <caption id="room-count" className="muted" aria-live="polite">
            {query ? `${rooms.length} of ${allRooms.length} rooms match` : `${rooms.length} rooms`}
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
