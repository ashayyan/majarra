/** One of a few choices side by side: a radio button drawn as a chip. */
export function Pick({ name, label, on, disabled = false, onPick }: { name: string; label: string; on: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <label className="god-pick">
      <input type="radio" name={name} checked={on} disabled={disabled} onChange={onPick} />
      <span className="chip">{label}</span>
    </label>
  );
}
