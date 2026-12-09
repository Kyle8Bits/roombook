import { useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

/** One row of the list: a single booking, or every date of a weekly series. */
type Item = { key: string; seriesId: number | null; bookings: Booking[] };

/** Groups a series' dates into one item, placed where its first date falls; the API lists bookings by date. */
function toItems(bookings: Booking[]): Item[] {
  const items: Item[] = [];
  const bySeries = new Map<number, Item>();
  for (const b of bookings) {
    if (!b.seriesId) {
      items.push({ key: `b${b.id}`, seriesId: null, bookings: [b] });
      continue;
    }
    let item = bySeries.get(b.seriesId);
    if (!item) {
      item = { key: `s${b.seriesId}`, seriesId: b.seriesId, bookings: [] };
      bySeries.set(b.seriesId, item);
      items.push(item);
    }
    item.bookings.push(b);
  }
  return items;
}

const CANCELLED_BY_ADMIN = "Cancelled by an admin";

/** A list of bookings with Cancel buttons; a weekly series is one row. Used by My bookings and All bookings. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);

  async function cancel(question: string, url: string) {
    if (!window.confirm(question)) return;
    setError("");
    try {
      await api("DELETE", url);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel the booking.");
    }
  }
  const cancelOne = (b: Booking) => cancel(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`, `/bookings/${b.id}`);

  function row({ key, seriesId, bookings: dates }: Item) {
    const [first] = dates;
    const active = dates.filter((b) => !b.cancelledByAdmin);
    const cancelled = <span className="muted">{CANCELLED_BY_ADMIN}</span>;
    return (
      <tr key={key}>
        <td>
          {seriesId === null ? (
            first.date
          ) : (
            <>
              <strong>Weekly</strong>
              <ul className="dates">
                {dates.map((b) => (
                  <li key={b.id}>
                    {b.date}{" "}
                    {b.cancelledByAdmin ? (
                      cancelled
                    ) : (
                      <button type="button" aria-label={`Cancel this date: ${b.date}`} onClick={() => cancelOne(b)}>
                        Cancel this date
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </td>
        <td>{first.start}–{first.end}</td>
        <td>{first.roomName}</td>
        {showWho && <td>{first.userName} ({first.userEmail})</td>}
        <td>
          {active.length === 0 ? (
            cancelled
          ) : seriesId === null ? (
            <button type="button" onClick={() => cancelOne(first)}>Cancel</button>
          ) : (
            <button
              type="button"
              onClick={() =>
                cancel(`Cancel all ${active.length} remaining dates of ${first.roomName}, ${first.start}–${first.end}?`, `/bookings/series/${seriesId}`)
              }
            >
              Cancel series
            </button>
          )}
        </td>
      </tr>
    );
  }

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
          <tbody>{toItems(bookings).map(row)}</tbody>
        </table>
      )}
    </>
  );
}
