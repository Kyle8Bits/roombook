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

/** The dates of a series, each with its own Cancel, or the admin's cancellation in its place. */
function SeriesDates({ dates, onCancel }: { dates: Booking[]; onCancel: (b: Booking) => void }) {
  return (
    <>
      Every week, {dates.length} {dates.length === 1 ? "date" : "dates"}
      <ul className="dates">
        {dates.map((d) => (
          <li key={d.id}>
            {d.date}{" "}
            {d.cancelledByAdmin ? (
              ADMIN_CANCELLED
            ) : (
              <button type="button" aria-label={`Cancel ${d.date}`} onClick={() => onCancel(d)}>Cancel</button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/** A list of bookings with a Cancel button each (a series: one per date, plus one for the whole series); used by My bookings and All bookings. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);

  async function cancel(question: string, path: string, done: string) {
    if (!window.confirm(question)) return;
    setError("");
    setNotice("");
    try {
      await api("DELETE", path);
      setNotice(done);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel the booking.");
    }
  }
  const cancelOne = (b: Booking) =>
    cancel(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`, `/bookings/${b.id}`, `Cancelled ${b.roomName} on ${b.date}.`);
  const cancelSeries = (b: Booking) =>
    cancel(
      `Cancel every date of ${b.roomName}, ${b.start}–${b.end}, weekly?`,
      `/bookings/series/${b.seriesId}`,
      `Cancelled every date of ${b.roomName}, ${b.start}–${b.end}.`,
    );

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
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
              let action;
              if (series) action = item.some((d) => !d.cancelledByAdmin) && <button type="button" onClick={() => cancelSeries(b)}>Cancel whole series</button>;
              else if (b.cancelledByAdmin) action = ADMIN_CANCELLED;
              else action = <button type="button" onClick={() => cancelOne(b)}>Cancel</button>;
              return (
                <tr key={b.id}>
                  <td>{series ? <SeriesDates dates={item} onCancel={cancelOne} /> : b.date}</td>
                  <td>{b.start}–{b.end}</td>
                  <td>{b.roomName}</td>
                  {showWho && <td>{b.userName} ({b.userEmail})</td>}
                  <td>{action}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
