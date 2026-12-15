import { useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

const ADMIN_CANCELLED = <span className="cancelled">Cancelled by an admin</span>;

/** A weekly series is one item; any other booking is an item of its own. Items keep the order of their first date. */
function group(bookings: Booking[]): Booking[][] {
  const items = new Map<string, Booking[]>();
  for (const b of bookings) {
    const key = b.seriesId ? `s${b.seriesId}` : `b${b.id}`;
    items.set(key, [...(items.get(key) ?? []), b]);
  }
  return [...items.values()];
}

/** A list of bookings with a Cancel button each (a series: one per date, plus one for the whole series); used by My bookings and All bookings. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);

  async function cancel(question: string, path: string) {
    if (!window.confirm(question)) return;
    setError("");
    try {
      await api("DELETE", path);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel the booking.");
    }
  }
  const cancelOne = (b: Booking) => cancel(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`, `/bookings/${b.id}`);

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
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
            {group(bookings).map((item) => {
              const [b] = item;
              const series = Boolean(b.seriesId);
              return (
                <tr key={item[0].id}>
                  <td>
                    {series ? (
                      <>
                        Every week, {item.length} dates
                        <ul className="dates">
                          {item.map((d) => (
                            <li key={d.id}>
                              {d.date}{" "}
                              {d.cancelledByAdmin ? (
                                ADMIN_CANCELLED
                              ) : (
                                <button type="button" aria-label={`Cancel ${d.date}`} onClick={() => cancelOne(d)}>Cancel</button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      b.date
                    )}
                  </td>
                  <td>{b.start}–{b.end}</td>
                  <td>{b.roomName}</td>
                  {showWho && <td>{b.userName} ({b.userEmail})</td>}
                  <td>
                    {series ? (
                      item.some((d) => !d.cancelledByAdmin) && (
                        <button
                          type="button"
                          onClick={() => cancel(`Cancel every date of ${b.roomName}, ${b.start}–${b.end}, weekly?`, `/bookings/series/${b.seriesId}`)}
                        >
                          Cancel whole series
                        </button>
                      )
                    ) : b.cancelledByAdmin ? (
                      ADMIN_CANCELLED
                    ) : (
                      <button type="button" onClick={() => cancelOne(b)}>Cancel</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
