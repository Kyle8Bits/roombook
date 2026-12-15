import { type FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TIMES, TimeSelect } from "../components/TimeSelect";

const FILTERS = ["q", "minCapacity", "floor", "date", "start", "end"] as const;
const SLOT = ["date", "start", "end"] as const;
type Filter = (typeof FILTERS)[number];

/** An address value as the filter bar writes it, so the bar shows what is applied: "09:30" is "9:30", floor "02" is "2". */
function asWritten(key: Filter, value: string): string {
  const time = /^0?(\d{1,2}):(\d{2})$/.exec(value);
  if ((key === "start" || key === "end") && time) return `${Number(time[1])}:${time[2]}`;
  if ((key === "floor" || key === "minCapacity") && /^-?\d+$/.test(value)) return String(Number(value));
  return value;
}

/** What a half-filled or backwards "free between" still needs, or "" when it is complete or unused. */
function slotHint(date: string, start: string, end: string): string {
  const missing = [!date && "a day", !start && "a start time", !end && "an end time"].filter((m): m is string => !!m);
  if (missing.length === 3) return "";
  if (missing.length) return `To see free rooms, pick ${missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}` : missing[0]}.`;
  // A time the list doesn't offer (an edited address) goes to the API, which says what is wrong with it.
  if (TIMES.includes(start) && TIMES.includes(end) && TIMES.indexOf(end) <= TIMES.indexOf(start)) return "The end time must be after the start time.";
  return "";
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
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [floors, setFloors] = useState<number[]>([]);
  const [listError, setListError] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const isAdmin = user?.role === "admin";
  const refresh = () => setRefreshKey((k) => k + 1);

  // The filters live in the address, so a reload or a shared link shows the same rooms.
  const filter = Object.fromEntries(FILTERS.map((k) => [k, asWritten(k, params.get(k) ?? "")])) as Record<Filter, string>;
  const filtering = FILTERS.some((k) => filter[k]);
  const hint = slotHint(filter.date, filter.start, filter.end);
  const sent = new URLSearchParams(FILTERS.filter((k) => filter[k]).map((k) => [k, filter[k]]));
  if (hint) SLOT.forEach((k) => sent.delete(k));
  const query = sent.toString() ? `?${sent}` : "";
  const slotApplied = !hint && SLOT.every((k) => filter[k]);

  function setFilter(key: Filter, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  const clearFilters = () => setParams({}, { replace: true });

  useEffect(() => {
    let stale = false;
    // A short wait while typing, and only the latest answer counts.
    const timer = setTimeout(() => {
      api<Room[]>("GET", `/rooms${query}`)
        .then((found) => {
          if (stale) return;
          setRooms(found);
          setListError("");
        })
        .catch((e) => {
          if (!stale) setListError(e.message);
        });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, refreshKey]);

  useEffect(() => {
    api<Room[]>("GET", "/rooms")
      .then((all) => setFloors([...new Set(all.map((r) => r.floor))].sort((a, b) => a - b)))
      .catch((e) => setError(e.message));
  }, [refreshKey]);
  // A whole-number floor from the address that no room is on yet still shows as chosen.
  const floorChoices = /^-?\d+$/.test(filter.floor) && !floors.includes(Number(filter.floor)) ? [...floors, Number(filter.floor)] : floors;
  const noMatch = !listError && rooms?.length === 0;

  async function remove(room: Room) {
    if (!window.confirm(`Delete ${room.name} and all its bookings?`)) return;
    try {
      await api("DELETE", `/rooms/${room.id}`);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the room.");
    }
  }

  return (
    <section>
      <h1>Rooms</h1>
      <form role="search" aria-label="Find a room" className="row" onSubmit={(e) => e.preventDefault()}>
        <label>
          Search by name
          <input type="search" value={filter.q} onChange={(e) => setFilter("q", e.target.value)} />
        </label>
        <label>
          Minimum capacity
          <input type="number" min={1} value={filter.minCapacity} onChange={(e) => setFilter("minCapacity", e.target.value)} />
        </label>
        <label>
          Floor
          <select value={filter.floor} onChange={(e) => setFilter("floor", e.target.value)}>
            <option value="">Any floor</option>
            {floorChoices.map((f) => (
              <option key={f} value={String(f)}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label>
          Free on
          <input type="date" value={filter.date} onChange={(e) => setFilter("date", e.target.value)} />
        </label>
        <TimeSelect id="free-from" label="From" blank="Pick a time" value={filter.start} onChange={(v) => setFilter("start", v)} />
        <TimeSelect id="free-to" label="To" blank="Pick a time" value={filter.end} onChange={(v) => setFilter("end", v)} />
        {filtering && !noMatch && (
          <button type="button" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </form>
      {hint && <p className="muted" role="status">{hint}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {listError ? (
        <p role="alert" className="error">{listError}</p>
      ) : !rooms ? (
        <p className="muted">Loading rooms…</p>
      ) : !rooms.length ? (
        <div className="empty">
          {filtering ? (
            <>
              <p>No rooms match these filters.</p>
              <button type="button" onClick={clearFilters}>
                Clear filters
              </button>
            </>
          ) : (
            <p>No rooms yet.{isAdmin && " Add one below."}</p>
          )}
        </div>
      ) : (
        <table>
          {slotApplied && (
            <caption>
              Free on {filter.date} from {filter.start} to {filter.end}
            </caption>
          )}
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
                        refresh();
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
          <RoomForm initial={EMPTY} submitLabel="Add room" onSave={async (d) => { await api("POST", "/rooms", toBody(d)); refresh(); }} />
        </>
      )}
    </section>
  );
}
