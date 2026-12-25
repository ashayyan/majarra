/**
 * Where a refused key or token is pasted again. Both places are on the same page as the account
 * rows: the keys under Pay-as-you-go API keys, which is folded, and the token in Devin's row.
 */
const show = (target: HTMLElement | null | undefined): void => {
  target?.scrollIntoView?.({ block: 'center' });
  target?.focus();
};

/** Opens the keys and puts the keyboard on this provider's Paste key. */
export function showKeyField(engine: string): void {
  const fold = document.querySelector<HTMLDetailsElement>('[data-api-keys-advanced]');
  if (!fold) return;
  fold.open = true;
  const row = fold.querySelector<HTMLElement>(`[data-model-api="${CSS.escape(engine)}"]`);
  show(row?.querySelector<HTMLElement>('button:not(:disabled)') ?? fold.querySelector('summary'));
}

/** Devin's row among the subscriptions: Paste token while there is none, else its menu, which replaces it. */
export function showTokenRow(): void {
  show(document.querySelector<HTMLElement>('[data-subscription="devin"] button:not(:disabled)'));
}
