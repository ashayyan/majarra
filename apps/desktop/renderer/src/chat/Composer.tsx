import {
  useId,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
} from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { MicButton } from '../voice/MicButton';
import { GoalToggle } from './GoalToggle';
import { PlusMenu, type PlusSection } from './PlusMenu';
import './composer.css';
import './dock.css';

export interface ComposerProps {
  /** The words in the box, and what to do when they change. `caret` is where the cursor stands after. */
  value: string;
  onChange: (text: string, caret: number) => void;
  /** Enter in the box, or a press on Send. Called while `ready` is false too: a slash command is not a message. */
  onSubmit: () => void;
  /** What Send does now, as its name and tooltip: Send, Queue, Start goal. */
  send: { label: string; ready: boolean };
  /** Shown while the box is empty: "Message Researcher". The box is named "Your message" unless boxProps names it. */
  placeholder: string;
  /** To put the cursor in the box from outside. */
  boxRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  /** What a list over the box puts on it (role, aria-expanded, aria-activedescendant), or maxLength. */
  boxProps?: TextareaHTMLAttributes<HTMLTextAreaElement> | undefined;
  /** Sees each key first; true means it was used and the composer leaves it alone. */
  onKey?: ((e: KeyboardEvent<HTMLTextAreaElement>) => boolean) | undefined;
  onCaret?: ((text: string, caret: number) => void) | undefined;
  /**
   * The + menu. With `onPress` the + does that one thing at once: the ask bar's window has no room
   * for a menu. Left out: no +.
   */
  plus?: { sections: readonly PlusSection[]; onOpen?: () => void } | { label: string; onPress: () => void; disabled?: boolean } | undefined;
  /** The Goal switch. Left out: no goal can start here. */
  goal?: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean } | undefined;
  /** When to ask, at the start of the row after Goal: a <PickMenu>. */
  ask?: ReactNode;
  /** What is on for the next message or the chat, after `ask`: its team, plan mode, web research. */
  chips?: ReactNode;
  /** The model, at the end of the row before the microphone: a <PickMenu>. */
  model?: ReactNode;
  /** The microphone. It shows only once voice input is ready. */
  mic?: { bridge: MajarraBridge | null | undefined; onText: (heard: string) => void; disabled?: boolean } | undefined;
  /** Another way to send, right before Send (Steer). */
  beside?: ReactNode;
  /** What goes with the message, over the words: attached files, the message being edited, the queue. */
  children?: ReactNode;
  /** Lists that open over the composer: commands, @names, skills. */
  over?: ReactNode;
  /** A quiet line in the row, where a room says who answers. */
  hint?: ReactNode;
  /** Files dropped on the composer or pasted in the box. Left out: neither is taken. */
  onFiles?: ((data: DataTransfer) => void) | undefined;
  /** A paste longer than LONG_PASTE. Left out: it is text like any other. */
  onLongText?: ((text: string) => void) | undefined;
}

/** A longer paste would bury what the person wrote. */
export const LONG_PASTE = 4_000;

/**
 * The message box: one component on Home, in chats, in rooms and in the ask bar. One line high, it grows with the
 * words. Enter sends and Shift+Enter starts a new line.
 * It holds no chat state: whoever mounts it keeps the words and decides what Send does.
 */
export function Composer({
  value,
  onChange,
  onSubmit,
  send,
  placeholder,
  boxRef,
  boxProps,
  onKey,
  onCaret,
  plus,
  goal,
  ask,
  chips,
  model,
  mic,
  beside,
  children,
  over,
  hint,
  onFiles,
  onLongText,
}: ComposerProps) {
  const t = useT();
  const id = useId();
  const [dragOver, setDragOver] = useState(false);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (onKey?.(e)) return;
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onSubmit();
  };
  const onDragOver = (e: DragEvent) => {
    if (!onFiles || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragOver) setDragOver(true);
  };
  const onDrop = (e: DragEvent) => {
    if (!onFiles || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    setDragOver(false);
    onFiles(e.dataTransfer);
  };
  const onPaste = (e: ClipboardEvent) => {
    // A pasted image or file is attached; pasted text stays text unless it is long.
    if (e.clipboardData.files.length > 0) {
      if (!onFiles) return;
      e.preventDefault();
      onFiles(e.clipboardData);
      return;
    }
    const text = onLongText ? e.clipboardData.getData('text/plain') : '';
    if (!onLongText || text.length <= LONG_PASTE) return;
    e.preventDefault();
    onLongText(text);
  };

  return (
    <form
      className="chat-composer"
      data-drop={dragOver || undefined}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      {over}
      {dragOver && (
        <p className="chat-drop-hint" role="status">
          {t('chatAttachDropHint')}
        </p>
      )}
      {children}
      <textarea
        ref={boxRef}
        className="chat-box"
        dir="auto"
        rows={1}
        value={value}
        placeholder={placeholder}
        aria-label={t('chatPromptLabel')}
        aria-describedby={`${id}-keys${hint ? ` ${id}-hint` : ''}`}
        {...boxProps}
        onPaste={onPaste}
        onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
        onSelect={(e) => onCaret?.(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      <p id={`${id}-keys`} className="sr-only">
        {t('chatPromptHint')}
      </p>
      <div className="chat-actions">
        {plus && 'sections' in plus && (
          <PlusMenu name={t('chatPlusMenu')} sections={plus.sections} {...(plus.onOpen && { onOpen: plus.onOpen })} />
        )}
        {plus && 'onPress' in plus && (
          <button type="button" className="btn btn-icon" aria-label={plus.label} title={plus.label} disabled={plus.disabled} onClick={plus.onPress}>
            <LineIcon name="plus" />
          </button>
        )}
        {goal && <GoalToggle {...goal} />}
        {ask}
        {chips}
        {hint && (
          <div id={`${id}-hint`} className="chat-hint">
            {hint}
          </div>
        )}
        <span className="chat-actions-gap" />
        {model}
        {mic && <MicButton bridge={mic.bridge} disabled={!mic.bridge || mic.disabled === true} onText={mic.onText} />}
        {beside}
        <button type="submit" className="chat-send" aria-label={send.label} title={send.label} aria-disabled={!send.ready}>
          <LineIcon name="send" />
        </button>
      </div>
    </form>
  );
}
