/** Minutes since midnight for "H:MM". */
export function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/** "H:MM" for minutes since midnight (on the hour or half hour). */
export function toTime(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
}

/** Half-hour steps from `from` to `to`, both included, as "H:MM". */
export function timesBetween(from: string, to: string): string[] {
  const times: string[] = [];
  for (let m = toMinutes(from); m <= toMinutes(to); m += 30) times.push(toTime(m));
  return times;
}

/** The app's whole day: bookings and opening hours fall between 8:00 and 20:00. */
export const TIMES = timesBetween("8:00", "20:00");

/** A length in minutes as people say it: "30 minutes", "2 hours", "1 hour 30 minutes". */
export function formatLength(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? "" : h === 1 ? "1 hour" : `${h} hours`;
  const mins = m === 0 ? "" : `${m} minutes`;
  return [hours, mins].filter(Boolean).join(" ");
}

/** The time `minutes` after `t`. */
export function addMinutes(t: string, minutes: number): string {
  return toTime(toMinutes(t) + minutes);
}

type Props = { id: string; label: string; value: string; onChange: (value: string) => void; options?: string[] };

export function TimeSelect({ id, label, value, onChange, options = TIMES }: Props) {
  return (
    <label htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}
