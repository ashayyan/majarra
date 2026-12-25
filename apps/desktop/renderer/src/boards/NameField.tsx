import { useEffect, useRef, useState } from 'react';
import { TILE_NAME_MAX } from './types';

interface NameFieldProps {
  label: string;
  value: string;
  className?: string;
  /** The new name, or null when it stays as it was. */
  onDone: (name: string | null) => void;
  /** Where the focus goes when the field had it to the end. */
  focusNext: () => void;
}

/** A name written in place: Enter or leaving it keeps the name, Escape puts the old one back. */
export function NameField({ label, value, className = '', onDone, focusNext }: NameFieldProps) {
  const [text, setText] = useState(value);
  const field = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  useEffect(() => field.current?.select(), []);
  const end = (name: string, byKey: boolean) => {
    if (over.current) return;
    over.current = true;
    onDone(name.trim() === '' || name.trim() === value ? null : name.trim());
    if (byKey) queueMicrotask(focusNext);
  };
  return (
    <input
      ref={field}
      type="text"
      className={`field ${className}`}
      aria-label={label}
      value={text}
      maxLength={TILE_NAME_MAX}
      dir="auto"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => end(text, false)}
      onKeyDown={(e) => {
        if ((e.key !== 'Enter' && e.key !== 'Escape') || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        end(e.key === 'Enter' ? text : value, true);
      }}
    />
  );
}
