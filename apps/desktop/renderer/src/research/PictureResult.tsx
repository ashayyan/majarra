import { useEffect, useMemo, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import type { ChatMessage, ToolEntry } from '../chat/chatState';
import { openFileView } from '../fileview/api';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { useMessageTools } from '../messages/messageTools';
import { readFilesChanged } from '../sheets/api';
import { findPictures, pictureSteps, type MadePicture } from './pictures';
import './models.css';

export interface PictureResultProps {
  bridge: MajarraBridge;
  threadId: string;
  message: ChatMessage;
}

/** Under a reply that made pictures: the pictures, each a press away from its file. */
export function PictureResult({ bridge, threadId, message }: PictureResultProps) {
  const steps = useMemo(() => pictureSteps(message.tools), [message.tools]);
  return steps.length > 0 && <Pictures bridge={bridge} threadId={threadId} steps={steps} at={message.at} />;
}

function Pictures({ bridge, threadId, steps, at }: { bridge: MajarraBridge; threadId: string; steps: readonly ToolEntry[]; at: string | undefined }) {
  const [made, setMade] = useState<readonly MadePicture[]>([]);
  useEffect(() => {
    let live = true;
    const look = () => void findPictures(bridge, threadId, steps, at).then((found) => live && setMade(found));
    look();
    const leave = bridge.onFilesChanged?.((payload) => void (readFilesChanged(payload)?.kind === 'library' && look()));
    return () => {
      live = false;
      leave?.();
    };
  }, [bridge, threadId, steps, at]);
  return (
    made.length > 0 && (
      <div className="pictures">
        {made.map((picture) => (
          <Picture key={picture.item.id} bridge={bridge} picture={picture} />
        ))}
      </div>
    )
  );
}

/** A view main gave out lapses after a while, so one that fails to load is asked for once more. */
const TRIES = 2;

function Picture({ bridge, picture: { item, words, folder } }: { bridge: MajarraBridge; picture: MadePicture }) {
  const t = useT();
  const { openFile } = useMessageTools();
  const [tries, setTries] = useState(1);
  /** undefined: on its way; null: it cannot be shown. */
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    if (item.missing || tries > TRIES) return undefined;
    let live = true;
    void openFileView(bridge, { libraryId: item.id }).then((opened) => live && setUrl((opened.ok && opened.file.frameUrl) || null));
    return () => void (live = false);
  }, [bridge, item.id, item.missing, tries]);
  if (item.missing) return <p className="source-note">{fillTemplate(t('modelPictureGone'), { name: item.name })}</p>;
  if (url === null || tries > TRIES) return <p className="source-note">{fillTemplate(t('modelPictureFailed'), { name: item.name })}</p>;
  const image = url && <img key={tries} src={url} alt={words} onError={() => setTries((n) => n + 1)} />;
  return (
    <figure className="picture" data-loading={image ? undefined : ''}>
      {openFile && image ? (
        <button type="button" className="picture-open" title={t('modelPictureOpen')} onClick={() => openFile(`${folder}${item.name}`)}>
          {image}
        </button>
      ) : (
        image
      )}
      <figcaption>{item.name}</figcaption>
    </figure>
  );
}
