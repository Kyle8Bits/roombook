import { useCallback, useEffect, useState } from "react";
import { type Booking, api } from "../api";

/** One standalone booking, or a weekly series grouped under its series id (dates ascending). */
type Group = { key: string; seriesId: number | null; bookings: Booking[] };

/** Group the flat list so a weekly series becomes a single item; standalone bookings stay on their own. */
function group(bookings: Booking[]): Group[] {
  const groups: Group[] = [];
  const index = new Map<number, number>();
  for (const b of bookings) {
    if (b.seriesId == null) {
      groups.push({ key: `b${b.id}`, seriesId: null, bookings: [b] });
    } else {
      const at = index.get(b.seriesId);
      if (at === undefined) {
        index.set(b.seriesId, groups.length);
        groups.push({ key: `s${b.seriesId}`, seriesId: b.seriesId, bookings: [b] });
      } else {
        groups[at].bookings.push(b);
      }
    }
  }
  return groups;
}

const cancelledByAdmin = (b: Booking) => b.cancelledBy === "admin";

/**
 * Bookings for My bookings and All bookings. A weekly series shows as one item listing its dates, with a
 * Cancel button per date and one for the whole series. A booking an admin cancelled is shown marked, with
 * no Cancel button, so the member sees an admin cancelled it.
 */
export function BookingList({ path, showWho, emptyText }: { path: string; showWho: boolean; emptyText: string }) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<Booking[]>("GET", path).then(setBookings).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);

  async function remove(apiPath: string) {
    setError("");
    try {
      await api("DELETE", apiPath);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel the booking.");
    }
  }

  function cancelOne(b: Booking) {
    if (window.confirm(`Cancel ${b.roomName} on ${b.date}, ${b.start}–${b.end}?`)) void remove(`/bookings/${b.id}`);
  }

  function cancelSeries(g: Group) {
    const active = g.bookings.filter((b) => !cancelledByAdmin(b));
    const n = active.length;
    if (window.confirm(`Cancel the whole weekly series of ${active[0].roomName} (${n} date${n === 1 ? "" : "s"})?`)) {
      void remove(`/bookings/series/${g.seriesId}`);
    }
  }

  // Clear an admin-cancelled notice from one's own list once it has been seen.
  const dismiss = (b: Booking) => void remove(`/bookings/${b.id}`);

  if (error && !bookings) return <p role="alert" className="error">{error}</p>;
  if (!bookings) return <p className="muted">Loading bookings…</p>;
  if (bookings.length === 0) return <p className="muted">{emptyText}</p>;

  const groups = group(bookings);
  // Columns are Date, Time, Room, [Booked by], action. The series header spans all but the action cell.
  const headSpan = showWho ? 4 : 3;

  return (
    <>
      {error && <p role="alert" className="error">{error}</p>}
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
          {groups.map((g) =>
            g.seriesId == null ? (
              <SingleRow key={g.key} b={g.bookings[0]} showWho={showWho} onCancel={cancelOne} onDismiss={dismiss} />
            ) : (
              <SeriesRows
                key={g.key}
                g={g}
                showWho={showWho}
                headSpan={headSpan}
                onCancelOne={cancelOne}
                onCancelSeries={cancelSeries}
                onDismiss={dismiss}
              />
            ),
          )}
        </tbody>
      </table>
    </>
  );
}

function SingleRow({
  b,
  showWho,
  onCancel,
  onDismiss,
}: {
  b: Booking;
  showWho: boolean;
  onCancel: (b: Booking) => void;
  onDismiss: (b: Booking) => void;
}) {
  return (
    <tr>
      <td>{b.date}</td>
      <td>{b.start}–{b.end}</td>
      <td>{b.roomName}</td>
      {showWho && <td>{b.userName} ({b.userEmail})</td>}
      <td>
        {cancelledByAdmin(b) ? (
          <Tombstone b={b} onDismiss={onDismiss} />
        ) : (
          <button type="button" onClick={() => onCancel(b)}>Cancel</button>
        )}
      </td>
    </tr>
  );
}

/** An admin-cancelled booking: the owner sees it was cancelled by an admin and can clear the notice. */
function Tombstone({ b, onDismiss }: { b: Booking; onDismiss: (b: Booking) => void }) {
  return (
    <>
      <span className="muted">Cancelled by an admin</span>{" "}
      <button type="button" onClick={() => onDismiss(b)}>Dismiss</button>
    </>
  );
}

function SeriesRows({
  g,
  showWho,
  headSpan,
  onCancelOne,
  onCancelSeries,
  onDismiss,
}: {
  g: Group;
  showWho: boolean;
  headSpan: number;
  onCancelOne: (b: Booking) => void;
  onCancelSeries: (g: Group) => void;
  onDismiss: (b: Booking) => void;
}) {
  const first = g.bookings[0];
  const last = g.bookings[g.bookings.length - 1];
  const hasActive = g.bookings.some((b) => !cancelledByAdmin(b));
  return (
    <>
      <tr>
        <td colSpan={headSpan}>
          <strong>Weekly series · {first.roomName}</strong> · {first.start}–{first.end} · {first.date} to {last.date}
          {showWho && <> · {first.userName} ({first.userEmail})</>}
        </td>
        <td>
          {hasActive && (
            <button type="button" onClick={() => onCancelSeries(g)}>Cancel series</button>
          )}
        </td>
      </tr>
      {g.bookings.map((b) => (
        <tr key={b.id}>
          <td>{b.date}</td>
          <td>{b.start}–{b.end}</td>
          <td>{b.roomName}</td>
          {showWho && <td>{b.userName}</td>}
          <td>
            {cancelledByAdmin(b) ? (
              <Tombstone b={b} onDismiss={onDismiss} />
            ) : (
              <button type="button" onClick={() => onCancelOne(b)}>Cancel this date</button>
            )}
          </td>
        </tr>
      ))}
    </>
  );
}
