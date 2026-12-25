import { useId } from 'react';
import { CATALOGUE_QUERY_MAX } from '../bridge';
import { LineIcon } from '../icons/LineIcon';

/** The search box over a list of apps. Esc clears the words first; with none, it closes the screen as elsewhere. */
export function AppSearch({ label, placeholder, value, onChange, hint }: { label: string; placeholder: string; value: string; onChange: (words: string) => void; hint?: string }) {
  const id = useId();
  return (
    <div className="app-search">
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <LineIcon name="search" className="app-search-mark" />
      <input
        id={id}
        className="field"
        type="search"
        dir="auto"
        autoComplete="off"
        spellCheck={false}
        maxLength={CATALOGUE_QUERY_MAX}
        placeholder={placeholder}
        value={value}
        aria-describedby={hint}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || value === '') return;
          e.preventDefault();
          onChange('');
        }}
      />
    </div>
  );
}
