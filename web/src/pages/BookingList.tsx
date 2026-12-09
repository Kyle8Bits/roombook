import { type ReactNode, useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

/** A list item: a single booking, or every date of one weekly series. */
type Item = Booking | Booking[];

/** Groups a series' dates into one item, placed where its first date falls; the API lists bookings by date. */
function toItems(bookings: Booking[]): Item[] {
  const items: Item[] = [];
  const bySeries = new Map<number, Booking[]>();
  for (const b of bookings) {
    if (!b.seriesId) {
      items.push(b);
      continue;
    }
    let dates = bySeries.get(b.seriesId);
    if (!dates) {
      dates = [];
      bySeries.set(b.seriesId, dates);
      items.push(dates);
    }
    dates.push(b);
  }
  return items;
}

const cancelledByAdmin = <span className="muted">Cancelled by an admin</span>;

type Cancel = (question: string, url: string) => void;
const cancelOne = (cancel: Cancel, b: Booking) => cancel(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`, `/bookings/${b.id}`);

/** A weekly series as one row: each date with its own cancel, and a cancel for every date still booked. */
function SeriesRow({ dates, showWho, cancel }: { dates: Booking[]; showWho: boolean; cancel: Cancel }) {
  const [first] = dates;
  const active = dates.filter((b) => !b.cancelledByAdmin);
  return (
    <tr>
      <td>
        <strong>Weekly</strong>
        <ul className="dates">
          {dates.map((b) => (
            <li key={b.id}>
              {b.date}{" "}
              {b.cancelledByAdmin ? (
                cancelledByAdmin
              ) : (
                <button type="button" aria-label={`Cancel this date: ${b.date}`} onClick={() => cancelOne(cancel, b)}>
                  Cancel this date
                </button>
              )}
            </li>
          ))}
        </ul>
      </td>
      <td>{first.start}–{first.end}</td>
      <td>{first.roomName}</td>
      {showWho && <td>{first.userName} ({first.userEmail})</td>}
      <td>
        {active.length === 0 ? (
          cancelledByAdmin
        ) : (
          <button
            type="button"
            onClick={() =>
              cancel(`Cancel all ${active.length} remaining weeks of ${first.roomName}, ${first.start}–${first.end}?`, `/bookings/series/${first.seriesId}`)
            }
          >
            Cancel all weeks
          </button>
        )}
      </td>
    </tr>
  );
}

/** A list of bookings with a Cancel button each; a weekly series is one row. Used by My bookings and All bookings. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: ReactNode }) {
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
            {toItems(bookings).map((item) =>
              Array.isArray(item) ? (
                <SeriesRow key={`s${item[0].seriesId}`} dates={item} showWho={showWho} cancel={cancel} />
              ) : (
                <tr key={item.id}>
                  <td>{item.date}</td>
                  <td>{item.start}–{item.end}</td>
                  <td>{item.roomName}</td>
                  {showWho && <td>{item.userName} ({item.userEmail})</td>}
                  <td>
                    {item.cancelledByAdmin ? (
                      cancelledByAdmin
                    ) : (
                      <button type="button" onClick={() => cancelOne(cancel, item)}>Cancel</button>
                    )}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </>
  );
}
