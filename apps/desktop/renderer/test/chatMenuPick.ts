import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Opens the chat header's menu and returns the item with this label. */
export async function chatMenuItem(user: UserEvent, more: string, label: string): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: more }));
  const item = (await screen.findByText(label)).closest<HTMLElement>('[role^="menuitem"]');
  if (!item) throw new Error(`no menu item ${label}`);
  return item;
}

/** Opens the chat header's menu and presses the item with this label. */
export async function pickChatMenu(user: UserEvent, more: string, label: string): Promise<void> {
  await user.click(await chatMenuItem(user, more, label));
}
