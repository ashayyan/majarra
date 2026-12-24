import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { VOICE_MAX_SECONDS, VOICE_MIN_SAMPLES, type MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { getVoice, transcribe, VOICE_CHANGED_EVENT } from './api';
import { startRecording, type CaptureDeps, type Recording } from './capture';
import { stopReading } from './readAloud';

/**
 * P12-B3: hold to talk. The button shows only while voice is on and a model is ready. The
 * microphone is open only while it is held (at most 30 seconds); the text goes into the text box
 * through `onText`, for the person to read and send. Nothing is sent from here.
 */

type Phase = 'idle' | 'starting' | 'listening' | 'working';

const NOTE: Readonly<Record<'noSpeech' | 'blocked' | 'failed', MessageKey>> = {
  noSpeech: 'voiceNoSpeech',
  blocked: 'voiceMicBlocked',
  failed: 'voiceFailed',
};

export function MicButton({
  bridge,
  onText,
  disabled = false,
  className = '',
  capture,
}: {
  bridge: MajarraBridge | null | undefined;
  onText: (text: string) => void;
  disabled?: boolean;
  className?: string;
  /** Tests only: a stand-in for the browser's microphone. */
  capture?: CaptureDeps;
}) {
  const t = useT();
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState<keyof typeof NOTE | null>(null);
  const recording = useRef<Recording | null>(null);
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const check = useCallback(async () => {
    if (!bridge) return;
    const result = await getVoice(bridge);
    if (alive.current) setReady(result.ok && result.status.ready);
  }, [bridge]);

  useEffect(() => {
    alive.current = true;
    void check();
    const again = () => void check();
    window.addEventListener(VOICE_CHANGED_EVENT, again);
    window.addEventListener('focus', again);
    return () => {
      alive.current = false;
      window.removeEventListener(VOICE_CHANGED_EVENT, again);
      window.removeEventListener('focus', again);
      if (timer.current !== null) clearTimeout(timer.current);
      recording.current?.cancel();
      recording.current = null;
    };
  }, [check]);

  const finish = useCallback(async () => {
    held.current = false;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const current = recording.current;
    recording.current = null;
    if (current === null || !bridge) return;
    setPhase('working');
    const samples = await current.stop();
    if (!alive.current) return;
    if (samples === null || samples.length < VOICE_MIN_SAMPLES) {
      setPhase('idle');
      setNote('noSpeech');
      return;
    }
    const result = await transcribe(bridge, samples);
    samples.fill(0);
    if (!alive.current) return;
    setPhase('idle');
    if (!result.ok) {
      setNote('failed');
      if (result.code === 'VOICE_NOT_READY') void check();
      return;
    }
    if (result.text.trim() === '') setNote('noSpeech');
    else {
      setNote(null);
      onText(result.text);
    }
  }, [bridge, check, onText]);

  const begin = useCallback(async () => {
    if (phase !== 'idle' || disabled || !bridge) return;
    held.current = true;
    // The microphone would hear the voice that reads.
    stopReading();
    setNote(null);
    setPhase('starting');
    let started: Recording;
    try {
      started = await startRecording(capture);
    } catch {
      if (alive.current) {
        setPhase('idle');
        setNote('blocked');
      }
      return;
    }
    if (!alive.current) {
      started.cancel();
      return;
    }
    recording.current = started;
    // Let go before the microphone opened: stop at once.
    if (!held.current) {
      void finish();
      return;
    }
    setPhase('listening');
    timer.current = setTimeout(() => void finish(), VOICE_MAX_SECONDS * 1000);
  }, [phase, disabled, bridge, capture, finish]);

  const release = () => {
    if (!held.current) return;
    held.current = false;
    if (recording.current !== null) void finish();
  };

  if (!ready || !bridge) return null;

  const isHoldKey = (event: KeyboardEvent) => event.key === ' ' || event.key === 'Enter';
  const status: MessageKey | null =
    phase === 'listening' ? 'voiceListening' : phase === 'working' ? 'voiceWorking' : note !== null ? NOTE[note] : null;

  return (
    <span className={`mic ${className}`.trim()}>
      <button
        type="button"
        className={`btn btn-icon mic-button${phase === 'listening' ? ' mic-listening' : ''}`}
        aria-label={t('voiceHold')}
        title={t('voiceHold')}
        aria-pressed={phase === 'listening'}
        disabled={disabled || phase === 'working'}
        data-mic={phase}
        onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          void begin();
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onKeyDown={(event) => {
          if (!isHoldKey(event)) return;
          event.preventDefault();
          if (!event.repeat) void begin();
        }}
        onKeyUp={(event) => {
          if (!isHoldKey(event)) return;
          event.preventDefault();
          release();
        }}
        onBlur={release}
      >
        <LineIcon name="mic" />
      </button>
      <span className="muted small mic-status" role="status" aria-live="polite">
        {status !== null ? t(status) : ''}
      </span>
    </span>
  );
}
