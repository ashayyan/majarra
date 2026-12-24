import type { ReactNode } from 'react';
import type { ReplyWhy } from './chatState';

/** Why a reply came from another model or bot than the chat's own. */
export const WhyMark: (props: { why: ReplyWhy }) => ReactNode = () => null;
