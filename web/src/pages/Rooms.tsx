import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type Room, api } from "../api";
import { useAuth } from "../auth";
import { TIMES, TimeSelect, normTime } from "../components/TimeSelect";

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

// The filter controls, as plain strings (what the inputs hold and what goes in the URL).
type Filters = { q: string; minCapacity: string; floor: string; date: string; start: string; end: string };
const NO_FILTERS: Filters = { q: "", minCapacity: "", floor: "", date: "", start: "9:00", end: "10:00" };

const isDateStr = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
// A free-between slot is usable only when both times are on the app's half-hour grid and the end is after the start.
const isValidSlot = (start: string, end: string) => TIMES.includes(start) && TIMES.includes(end) && TIMES.indexOf(end) > TIMES.indexOf(start);

/** Seed the filters from the URL, dropping any part that can't be represented, so a shared link or a reload
 *  reproduces the same result and a bad hand-edited link just loses the bad part. */
function fromParams(params: URLSearchParams): Filters {
  const rawFloor = params.get("floor") ?? "";
  const rawDate = params.get("date") ?? "";
  return {
    q: params.get("q") ?? "",
    minCapacity: params.get("minCapacity") ?? "",
    floor: rawFloor !== "" && Number.isInteger(Number(rawFloor)) ? String(Number(rawFloor)) : "",
    date: isDateStr(rawDate) ? rawDate : "",
    start: normTime(params.get("start"), NO_FILTERS.start),
    end: normTime(params.get("end"), NO_FILTERS.end),
  };
}

/** The query string for the API (and the address bar), keeping only the filters that are set and well-formed,
 *  so the page never sends junk the API would reject. */
function buildQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  const cap = Number(f.minCapacity);
  if (f.minCapacity.trim() && Number.isInteger(cap) && cap >= 1) p.set("minCapacity", String(cap));
  if (f.floor !== "" && Number.isInteger(Number(f.floor))) p.set("floor", String(Number(f.floor)));
  if (isDateStr(f.date) && isValidSlot(f.start, f.end)) {
    p.set("date", f.date);
    p.set("start", f.start);
    p.set("end", f.end);
  }
  return p.toString();
}

export function Rooms() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [, setParams] = useSearchParams();
  const [form, setForm] = useState<Filters>(() => fromParams(new URLSearchParams(window.location.search)));
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const query = buildQuery(form);
  const hasFilters = query !== "";
  const freeActive = isDateStr(form.date) && isValidSlot(form.start, form.end);
  const clearFilters = () => setForm(NO_FILTERS);

  // The floors to choose from: those the rooms use, plus whatever floor the URL asked for (so the control
  // always shows the floor that is actually applied, even one no room sits on).
  const floors = [...new Set(allRooms.map((r) => r.floor))];
  const chosenFloor = Number(form.floor);
  if (form.floor !== "" && Number.isInteger(chosenFloor) && !floors.includes(chosenFloor)) floors.push(chosenFloor);
  floors.sort((a, b) => a - b);

  // All rooms, unfiltered: the floor options come from this.
  const loadAll = useCallback(() => {
    api<Room[]>("GET", "/rooms").then(setAllRooms).catch((e) => setError(e.message));
  }, []);
  useEffect(loadAll, [loadAll]);

  // Keep the address in step with the filters and fetch the matching rooms. Debounced so typing a name
  // doesn't refetch on every keystroke; `live` drops a stale response so an older request can't overwrite a
  // newer one; the list is not blanked between fetches, only on first load. `tick` re-runs it after an edit.
  // setParams is intentionally left out of the deps: its identity changes when the URL updates, which would
  // otherwise fire a second identical fetch for every change.
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      setParams(query, { replace: true });
      api<Room[]>("GET", `/rooms${query ? `?${query}` : ""}`)
        .then((r) => { if (live) { setRooms(r); setError(""); } })
        .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load rooms."); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, tick]);

  const refresh = () => {
    loadAll();
    setTick((n) => n + 1);
  };

  async function remove(room: Room) {
    if (!window.confirm(`Delete ${room.name} and all its bookings?`)) return;
    try {
      await api("DELETE", `/rooms/${room.id}`);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the room.");
    }
  }

  // Carry the free-between day and slot into the room so booking opens on the day the search was about.
  const roomQuery = freeActive ? `?date=${form.date}&start=${encodeURIComponent(form.start)}&end=${encodeURIComponent(form.end)}` : "";
  const showEmpty = rooms !== null && rooms.length === 0;

  return (
    <section>
      <h1>Rooms</h1>

      <form className="row filters" role="search" aria-label="Find a room" onSubmit={(e) => e.preventDefault()}>
        <input aria-label="Search by name" placeholder="Search by name" value={form.q} onChange={(e) => setForm({ ...form, q: e.target.value })} />
        <input aria-label="Minimum capacity" placeholder="Min capacity" type="number" min={1} value={form.minCapacity} onChange={(e) => setForm({ ...form, minCapacity: e.target.value })} />
        <label htmlFor="floor-filter">
          Floor
          <select id="floor-filter" aria-label="Filter by floor" value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })}>
            <option value="">Any floor</option>
            {floors.map((f) => (
              <option key={f} value={String(f)}>{f}</option>
            ))}
          </select>
        </label>
        <fieldset className="free-between">
          <legend>Free between</legend>
          <label htmlFor="free-on">
            On
            <input id="free-on" aria-label="Free on" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <TimeSelect id="free-from" label="Free from" value={form.start} onChange={(start) => setForm({ ...form, start })} />
          <TimeSelect id="free-until" label="Free until" value={form.end} onChange={(end) => setForm({ ...form, end })} />
        </fieldset>
        {hasFilters && !showEmpty && <button type="button" onClick={clearFilters}>Clear filters</button>}
      </form>

      {form.date && !freeActive && <p role="alert" className="error">The end time must be after the start time.</p>}
      {freeActive && <p className="muted">Showing rooms free on {form.date} from {form.start} to {form.end}.</p>}
      {error && <p role="alert" className="error">{error}</p>}

      {rooms === null && !error ? (
        <p className="muted">Loading rooms…</p>
      ) : showEmpty ? (
        hasFilters ? (
          <div className="empty">
            <p className="muted">No rooms match your filters.</p>
            <button type="button" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <p className="muted">No rooms yet.</p>
        )
      ) : rooms !== null ? (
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
                        refresh();
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={room.id}>
                  <td><Link to={`/rooms/${room.id}${roomQuery}`}>{room.name}</Link></td>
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
      ) : null}
      {isAdmin && (
        <>
          <h2>Add a room</h2>
          <RoomForm initial={EMPTY} submitLabel="Add room" onSave={async (d) => { await api("POST", "/rooms", toBody(d)); refresh(); }} />
        </>
      )}
    </section>
  );
}
