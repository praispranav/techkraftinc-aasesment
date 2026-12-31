interface Props {
  value: number;
  /** The most this order can have. */
  most: number;
  onChange: (quantity: number) => void;
}

/** A larger number of standing tickets can be typed instead of tapped. */
export function StandingStepper({ value, most, onChange }: Props) {
  return (
    <span className="stepper">
      <button type="button" aria-label="Remove one standing ticket" disabled={value === 0} onClick={() => onChange(value - 1)}>−</button>
      <input type="number" inputMode="numeric" min={0} max={most} aria-label="Standing tickets" value={value}
        onFocus={(e) => e.target.select()} onChange={(e) => onChange(Number(e.target.value))} />
      <button type="button" aria-label="Add one standing ticket" disabled={value >= most} onClick={() => onChange(value + 1)}>+</button>
    </span>
  );
}
