// Half-hour steps between 8:00 and 20:00, as "H:MM".
export const TIMES = Array.from({ length: 25 }, (_, i) => {
  const minutes = 8 * 60 + i * 30;
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
});

/** A time from a URL (e.g. a zero-padded "09:00") normalised to the grid's "9:00", or `fallback` when it isn't on the grid. */
export function normTime(raw: string | null | undefined, fallback: string): string {
  const m = raw ? /^(\d{1,2}):(00|30)$/.exec(raw) : null;
  const t = m ? `${Number(m[1])}:${m[2]}` : "";
  return TIMES.includes(t) ? t : fallback;
}

type Props = { id: string; label: string; value: string; onChange: (value: string) => void };

export function TimeSelect({ id, label, value, onChange }: Props) {
  return (
    <label htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {TIMES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}
