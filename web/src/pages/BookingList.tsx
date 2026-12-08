import { useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

/** A booking on its own, or a weekly series shown as one item with all its dates. */
type Group = { seriesId: string | null; items: Booking[] };

/** Group bookings so a weekly series (shared seriesId) becomes one item; standalone bookings stay single.
 *  Items within a group go by date; groups go by their earliest date and time. */
function groupBookings(bookings: Booking[]): Group[] {
  const bySeries = new Map<string, Group>();
  const groups: Group[] = [];
  for (const b of bookings) {
    if (b.seriesId) {
      let group = bySeries.get(b.seriesId);
      if (!group) {
        group = { seriesId: b.seriesId, items: [] };
        bySeries.set(b.seriesId, group);
        groups.push(group);
      }
      group.items.push(b);
    } else {
      groups.push({ seriesId: null, items: [b] });
    }
  }
  const hm = (t: string) => t.padStart(5, "0"); // "9:00" → "09:00" so times sort by clock, not by text
  for (const g of groups) g.items.sort((a, b) => a.date.localeCompare(b.date) || hm(a.start).localeCompare(hm(b.start)));
  return groups.sort((a, b) => a.items[0].date.localeCompare(b.items[0].date) || hm(a.items[0].start).localeCompare(hm(b.items[0].start)));
}

/** A list of bookings with a Cancel button each; used by My bookings and All bookings.
 *  A weekly series shows as one item: each date can be cancelled, or the whole series at once. */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);

  async function run(label: string, done: string, request: () => Promise<unknown>) {
    if (!window.confirm(label)) return;
    setError("");
    setNotice("");
    try {
      await request();
      setNotice(done);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel.");
    }
  }

  const cancelOne = (b: Booking) =>
    run(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`, `Cancelled ${b.date}.`, () => api("DELETE", `/bookings/${b.id}`));
  const cancelSeries = (g: Group, active: number) =>
    run(
      `Cancel the whole weekly series in ${g.items[0].roomName} (${active} ${active === 1 ? "date" : "dates"})?`,
      "Series cancelled.",
      () => api("DELETE", `/bookings/series/${g.seriesId}`),
    );

  /** The action cell for one date: a Cancel button, or a note that an admin cancelled it. */
  const dateAction = (b: Booking) =>
    b.cancelledAt ? (
      <span className="muted">Cancelled by an admin</span>
    ) : (
      <button type="button" onClick={() => cancelOne(b)}>
        Cancel
      </button>
    );

  if (error && !bookings) return <p role="alert" className="error">{error}</p>;
  if (!bookings) return <p className="muted">Loading bookings…</p>;
  if (bookings.length === 0) return <p className="muted">{emptyText}</p>;

  const groups = groupBookings(bookings);

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="ok">{notice}</p>}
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
        {groups.map((g) => {
          const first = g.items[0];
          if (!g.seriesId) {
            return (
              <tbody key={`b${first.id}`}>
                <tr className={first.cancelledAt ? "cancelled" : undefined}>
                  <td>{first.date}</td>
                  <td>{first.start}–{first.end}</td>
                  <td>{first.roomName}</td>
                  {showWho && <td>{first.userName} ({first.userEmail})</td>}
                  <td>{dateAction(first)}</td>
                </tr>
              </tbody>
            );
          }
          const active = g.items.filter((b) => !b.cancelledAt).length;
          return (
            <tbody key={`s${g.seriesId}`} className="series">
              <tr className="series-head">
                <td>Weekly · {g.items.length} {g.items.length === 1 ? "date" : "dates"}</td>
                <td>{first.start}–{first.end}</td>
                <td>{first.roomName}</td>
                {showWho && <td>{first.userName} ({first.userEmail})</td>}
                <td>
                  {active > 0 && (
                    <button type="button" onClick={() => cancelSeries(g, active)}>
                      Cancel series
                    </button>
                  )}
                </td>
              </tr>
              {g.items.map((b) => (
                <tr key={b.id} className={b.cancelledAt ? "series-date cancelled" : "series-date"}>
                  <td>{b.date}</td>
                  <td />
                  <td />
                  {showWho && <td />}
                  <td>{dateAction(b)}</td>
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
    </>
  );
}
