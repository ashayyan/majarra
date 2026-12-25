import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { useT } from '../i18n';
import { renameChat } from './essentialsApi';
import './essentials.css';

const TITLE_MAX = 200;

/** A chat's name while the person writes a new one: Enter or leaving it saves, Escape keeps the old one. */
export function RenameField({ bridge, chat, onDone }: { bridge: MajarraBridge; chat: { id: string; title: string }; onDone: (title: string | null) => void }) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(chat.title);
  const [failed, setFailed] = useState<'chatRenameFailed' | 'chatRenameKey' | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  useEffect(() => {
    box.current?.focus();
    box.current?.select();
  }, []);

  const save = async () => {
    const title = name.trim();
    if (busy.current) return;
    if (title === '' || title === chat.title) return onDone(null);
    busy.current = true;
    const r = await renameChat(bridge, chat.id, title);
    busy.current = false;
    if (r.ok) return onDone(r.data);
    setFailed(r.code === HELD ? 'chatRenameKey' : 'chatRenameFailed');
    box.current?.focus();
  };

  return (
    <span className="chat-rename" data-keeps-drawer="">
      <input
        ref={box}
        type="text"
        className="chat-rename-input"
        dir="auto"
        maxLength={TITLE_MAX}
        aria-label={fillTemplate(t('chatRenameLabel'), { name: chat.title })}
        aria-invalid={failed !== null || undefined}
        aria-describedby={failed ? id : undefined}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setFailed(null);
        }}
        onBlur={() => {
          if (!failed) void save();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            // Nothing is left to save when the field goes.
            busy.current = true;
            onDone(null);
          }
        }}
      />
      {failed && (
        <span id={id} role="alert" className="chat-rename-failed">
          {t(failed)}
        </span>
      )}
    </span>
  );
}
