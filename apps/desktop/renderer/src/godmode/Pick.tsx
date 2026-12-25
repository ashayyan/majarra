import { ChoiceCheck } from '../bots/EditorSheet';

/** One of a few answers, drawn like every other; one that cannot be picked now stays to be read. */
export function Pick({ name, label, on, disabled = false, onPick }: { name: string; label: string; on: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <label className="choice god-pick">
      <input type="radio" name={name} checked={on} disabled={disabled} onChange={onPick} />
      <ChoiceCheck />
      <span>{label}</span>
    </label>
  );
}
