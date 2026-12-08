// Half-hour steps between 8:00 and 20:00, as "H:MM".
export const TIMES = Array.from({ length: 25 }, (_, i) => {
  const minutes = 8 * 60 + i * 30;
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
});

type Props = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Prepend a blank option so the select can be left unset (used by the Rooms filter). */
  emptyLabel?: string;
};

export function TimeSelect({ id, label, value, onChange, emptyLabel }: Props) {
  return (
    <label htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {TIMES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}
