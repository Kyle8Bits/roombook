import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type Booking, type Room, api } from "../api";
import { noLongerFit, shortLimit } from "../hours";

/** A list of bookings with a Cancel button each; used by My bookings and All bookings (admin, which marks misfits). */
export function BookingList({ path, admin, emptyText }: { path: string; admin: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [limits, setLimits] = useState(new Map<number, number | null>());
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();

  useEffect(() => {
    if (admin) api<Room[]>("GET", "/rooms").then((rooms) => setLimits(new Map(rooms.map((r) => [r.id, r.maxMinutes])))).catch(() => {});
  }, [admin]);

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);

  async function cancel(b: Booking) {
    if (!window.confirm(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`)) return;
    setError("");
    try {
      await api("DELETE", `/bookings/${b.id}`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel the booking.");
    }
  }

  function mark(b: Booking) {
    if (b.doesNotFit === "hours") return "Outside opening hours";
    const limit = b.roomId === undefined ? null : limits.get(b.roomId);
    return limit ? `Longer than the ${shortLimit(limit)} limit` : "Longer than the room's limit";
  }

  const misfits = bookings?.filter((b) => b.doesNotFit) ?? [];
  const onlyMisfits = params.get("only") === "misfits" && misfits.length > 0;
  const shown = onlyMisfits ? misfits : bookings;

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
      {misfits.length > 0 && (
        <div className="row">
          <p className="warn">{noLongerFit(misfits.length)} their room's hours or longest booking.</p>
          <label className="check">
            <input type="checkbox" checked={onlyMisfits} onChange={(e) => setParams(e.target.checked ? { only: "misfits" } : {}, { replace: true })} />
            Show only these
          </label>
        </div>
      )}
      {!shown ? (
        <p className="muted">Loading bookings…</p>
      ) : shown.length === 0 ? (
        <p className="muted">
          {emptyText} <Link to="/rooms">Book a room</Link>
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
              <th>Room</th>
              {admin && <th>Booked by</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((b) => (
              <tr key={b.id}>
                <td>{b.date}</td>
                <td>
                  {b.start}–{b.end}
                  {b.doesNotFit && <span className="warn"> · {mark(b)}</span>}
                </td>
                <td>{b.roomName}</td>
                {admin && <td>{b.userName} ({b.userEmail})</td>}
                <td>
                  <button type="button" onClick={() => cancel(b)}>Cancel</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
