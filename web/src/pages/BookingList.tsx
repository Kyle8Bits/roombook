import { useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

/** A list of bookings with a Cancel button each; used by My bookings and All bookings. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);
  const outside = bookings?.filter((b) => b.outsideHours).length ?? 0;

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

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
      {!bookings ? (
        <p className="muted">Loading bookings…</p>
      ) : bookings.length === 0 ? (
        <p className="muted">{emptyText}</p>
      ) : (
        <>
          {outside > 0 && (
            <p role="status">
              {outside === 1 ? "1 booking is" : `${outside} bookings are`} outside opening hours. They were made before the room's
              hours changed: cancel them or tell the people who booked.
            </p>
          )}
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Time</th>
                <th>Room</th>
                {showWho && <th>Booked by</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id}>
                  <td>{b.date}</td>
                  <td>
                    {b.start}–{b.end}
                    {b.outsideHours && <span className="flag">Outside opening hours</span>}
                  </td>
                  <td>{b.roomName}</td>
                  {showWho && <td>{b.userName} ({b.userEmail})</td>}
                  <td>
                    <button type="button" onClick={() => cancel(b)}>Cancel</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
