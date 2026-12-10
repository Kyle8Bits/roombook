import { useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

/** A list of bookings with a Cancel button each; used by My bookings and All bookings. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");
  const breaking = bookings?.filter((b) => b.breaksRules).length ?? 0;
  // Only All bookings checks each booking against its room's rules; My bookings has no breaksRules.
  const checked = bookings?.some((b) => b.breaksRules !== undefined);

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

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
      {breaking > 0 ? (
        <p className="error">
          {breaking === 1
            ? "1 upcoming booking is outside its room's current hours or limit."
            : `${breaking} upcoming bookings are outside their room's current hours or limit.`}
        </p>
      ) : (
        checked && <p className="ok">All upcoming bookings fit their room's hours and limit.</p>
      )}
      {!bookings ? (
        <p className="muted">Loading bookings…</p>
      ) : bookings.length === 0 ? (
        <p className="muted">{emptyText}</p>
      ) : (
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
                  {b.breaksRules && <div className="error">{b.breaksRules}</div>}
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
      )}
    </>
  );
}
