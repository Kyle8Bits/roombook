type Props = { id: string; label: string; value: string; options: string[]; onChange: (value: string) => void };

export function TimeSelect({ id, label, value, options, onChange }: Props) {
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
