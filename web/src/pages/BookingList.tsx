import { useCallback, useEffect, useState } from "react";
import { type Booking, api, weekday } from "../api";

/** A single booking, or every date of a weekly repeat. */
type Item = { key: string; seriesId: number | null; dates: Booking[] };

/** Groups a weekly repeat's bookings into one item, placed at its first date; the list arrives in date order. */
function toItems(bookings: Booking[]): Item[] {
  const items: Item[] = [];
  const bySeries = new Map<number, Item>();
  for (const b of bookings) {
    const series = b.seriesId ? bySeries.get(b.seriesId) : undefined;
    if (series) {
      series.dates.push(b);
      continue;
    }
    const item = { key: b.seriesId ? `s${b.seriesId}` : `b${b.id}`, seriesId: b.seriesId ?? null, dates: [b] };
    if (b.seriesId) bySeries.set(b.seriesId, item);
    items.push(item);
  }
  return items;
}

const CANCELLED = <span className="muted">Cancelled by an admin</span>;

type Cancel = (question: string, url: string) => void;
type RowProps = { showWho: boolean; cancel: Cancel };

const cancelDate = (b: Booking, cancel: Cancel) =>
  cancel(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`, `/bookings/${b.id}`);

/** Time, room and (for admins) who booked: the same for every date of an item. */
function Details({ b, showWho }: { b: Booking; showWho: boolean }) {
  return (
    <>
      <td>{b.start}–{b.end}</td>
      <td>{b.roomName}</td>
      {showWho && <td>{b.userName} ({b.userEmail})</td>}
    </>
  );
}

function BookingRow({ b, showWho, cancel }: RowProps & { b: Booking }) {
  return (
    <tr>
      <td>{b.date}</td>
      <Details b={b} showWho={showWho} />
      <td>{b.cancelledBy ? CANCELLED : <button type="button" onClick={() => cancelDate(b, cancel)}>Cancel</button>}</td>
    </tr>
  );
}

function SeriesRow({ item, showWho, cancel }: RowProps & { item: Item }) {
  const [first] = item.dates;
  const open = item.dates.filter((b) => !b.cancelledBy).length;
  return (
    <tr>
      <td>
        <strong>Every week on {weekday(first.date)}</strong>
        <ul className="dates">
          {item.dates.map((b) => (
            <li key={b.id}>
              {b.date}{" "}
              {b.cancelledBy ? CANCELLED : (
                <button type="button" className="small" onClick={() => cancelDate(b, cancel)}>Cancel this date</button>
              )}
            </li>
          ))}
        </ul>
      </td>
      <Details b={first} showWho={showWho} />
      <td>
        {open === 0 ? CANCELLED : (
          <button
            type="button"
            onClick={() => cancel(`Cancel all ${open} dates of ${first.roomName}, every week ${first.start}–${first.end}?`, `/series/${item.seriesId}`)}
          >
            Cancel all dates
          </button>
        )}
      </td>
    </tr>
  );
}

/** A list of bookings with Cancel buttons; a weekly repeat is one item. Used by My bookings and All bookings. */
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
              item.seriesId ? (
                <SeriesRow key={item.key} item={item} showWho={showWho} cancel={cancel} />
              ) : (
                <BookingRow key={item.key} b={item.dates[0]} showWho={showWho} cancel={cancel} />
              ),
            )}
          </tbody>
        </table>
      )}
    </>
  );
}
