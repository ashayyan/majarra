import { useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { getChatTools, setChatTools, toggled, type ChatToolView } from './chatTools';
import type { PlusEntry, PlusSection } from './PlusMenu';
import { hasSkillRef, withoutSkillRef, withSkillRef } from './slash';
import type { Attachments } from './useAttachments';

interface PlusInput {
  bridge: MajarraBridge | null;
  threadId: string | null;
  room: boolean;
  canAttach: boolean;
  attach: Attachments;
  /** The chat's git copy: what its row says, and what it opens. Null where a chat can have none. */
  code: { label: string; run: () => void } | null;
  onOpenFile: () => void;
  draft: string;
  setDraft: (change: (now: string) => string) => void;
  skillNames: ReadonlySet<string>;
  /** What the other parts of the app offer here: sheets, teams, saved prompts, web research. */
  tools: PlusEntry[];
  onSkills: () => void;
  /** A row was used: what an earlier command said goes away. */
  onUsed: () => void;
}

/**
 * The composer's "+" menu (composer, 2026-12-19): what goes with the message, where the chat works,
 * and the skills and connected apps it uses.
 */
export function usePlusSections({ bridge, threadId, room, canAttach, attach, code, onOpenFile, draft, setDraft, skillNames, tools, onSkills, onUsed }: PlusInput) {
  const t = useT();
  const [chatTools, setChatToolsView] = useState<ChatToolView[]>([]);
  // The apps turned off before a new chat has an id, set right before its first run.
  const [pendingOff, setPendingOff] = useState<string[]>([]);
  const refreshTools = () => {
    if (!bridge || room) return;
    void getChatTools(bridge, threadId).then((tools) => {
      if (!tools) return;
      // A new chat keeps the apps the person turned off before its first message.
      setChatToolsView(threadId ? tools : tools.map((tool) => ({ ...tool, on: !pendingOff.includes(tool.id) })));
    });
  };
  const toggleTool = (id: string) => {
    const next = toggled(chatTools, id);
    setChatToolsView(next.tools);
    if (!bridge) return;
    if (threadId) {
      void setChatTools(bridge, threadId, next.off).then((tools) => {
        if (tools) setChatToolsView(tools);
      });
    } else setPendingOff(next.off);
  };
  const skillList = [...skillNames].sort((a, b) => a.localeCompare(b)).slice(0, 6);
  const plusSections: PlusSection[] = [
    {
      id: 'attach',
      label: t('composerSecAttach'),
      entries: canAttach
        ? [
            { id: 'files', icon: 'file', label: t('chatAttachFiles'), run: () => void attach.pick() },
            { id: 'images', icon: 'image', label: t('composerImages'), hint: t('composerImagesHint'), run: () => attach.pickImages() },
            { id: 'shot', icon: 'shot', label: t('composerShot'), hint: t('composerShotHint'), run: attach.awaitShot },
            { id: 'folder', icon: 'folder', label: t('chatAttachFolder'), run: () => void attach.pick('folder') },
            { id: 'link', icon: 'link', label: t('chatAttachLink'), run: attach.openLink },
          ]
        : [],
    },
    {
      id: 'work',
      label: t('composerSecWork'),
      entries: [
        ...(canAttach
          ? [
              { id: 'repo', icon: 'repo' as const, label: t('composerRepoLocal'), hint: t('composerRepoLocalHint'), run: () => void attach.pick('folder') },
              { id: 'repo-link', icon: 'repo' as const, label: t('composerRepoGithub'), run: attach.openLink },
            ]
          : []),
        ...(code ? [{ id: 'code', icon: 'code' as const, ...code }] : []),
        ...(bridge ? [{ id: 'open-file', icon: 'open' as const, label: t('composerOpenFile'), run: onOpenFile }] : []),
      ],
    },
    { id: 'tools', label: t('chatPlusTools'), entries: tools },
    {
      id: 'skills',
      label: t('composerSecSkills'),
      entries: bridge
        ? [
            ...skillList.map((name) => ({
              id: `skill:${name}`,
              icon: 'skill' as const,
              label: `/${name}`,
              checked: hasSkillRef(draft, name),
              keepOpen: true,
              run: () => {
                setDraft((now) => (hasSkillRef(now, name) ? withoutSkillRef(now) : withSkillRef(now, name)));
                onUsed();
              },
            })),
            { id: 'skills', icon: 'skill' as const, label: t('chatSkills'), run: () => onSkills() },
          ]
        : [],
    },
    ...(bridge && !room
      ? [
          {
            id: 'apps',
            label: t('composerSecApps'),
            entries: chatTools.map((tool) => ({
              id: `app:${tool.id}`,
              icon: 'app' as const,
              label: tool.name,
              hint: tool.local ? t('composerAppLocal') : undefined,
              checked: tool.on,
              keepOpen: true,
              run: () => toggleTool(tool.id),
            })),
            note: t('composerAppsNone'),
          },
        ]
      : []),
  ];
  return {
    sections: plusSections,
    onOpen: refreshTools,
    /** Hands a new chat the apps it was told to leave out. */
    settle: async (id: string) => {
      if (!bridge || pendingOff.length === 0) return;
      await setChatTools(bridge, id, pendingOff);
      setPendingOff([]);
    },
  };
}
