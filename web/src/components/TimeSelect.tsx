import { TIMES } from "../time";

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
