/**
 * Skills pop-up, Install tab: a small starter set, written for Majarra and bundled as data. Each one
 * is saved as the person's own shared skill, only when they press Add. Steps never send, pay or post
 * on their own: anything like that still waits for the person.
 */
export interface StarterSkill {
  /** A spec skill name (small English letters, numbers and dashes). */
  readonly name: string;
  readonly description: string;
  readonly steps: string;
}

const lines = (...l: string[]): string => l.map((s, i) => `${i + 1}. ${s}`).join('\n');

export const STARTER_SKILLS: readonly StarterSkill[] = Object.freeze([
  {
    name: 'meeting-notes',
    description: 'Turn meeting notes into a summary, decisions and actions',
    steps: lines(
      'Read all the notes before writing.',
      'Write a summary of three lines at most.',
      'List the decisions made, one per line.',
      'List the actions: what, who, and the due date if one was given.',
      'Ask about anything unclear instead of guessing.',
    ),
  },
  {
    name: 'email-reply-draft',
    description: 'Draft a reply to an email in my voice, without sending it',
    steps: lines(
      'Read the email and note what the sender asks for.',
      'Write a short, polite reply that answers each ask.',
      'Use my usual tone, as you know it from my earlier messages.',
      'Put anything I need to confirm, like a date or a number, in brackets.',
      'Show me the draft. Do not send it.',
    ),
  },
  {
    name: 'weekly-summary',
    description: 'Summarize my week: what got done, what is left, what needs a decision',
    steps: lines(
      "Gather this week's work from our chats and tasks.",
      'Write three lists: done, left, needs my decision.',
      'Keep each item to one line.',
      'End with the three most important things for next week.',
    ),
  },
  {
    name: 'research-brief',
    description: 'Research a topic and write a short brief with sources',
    steps: lines(
      'Ask me what the research is for if it is not clear.',
      'Look at three reliable sources at least.',
      'Write the findings in five points.',
      'Say where sources disagree and what you could not confirm.',
      'List the sources at the end.',
    ),
  },
  {
    name: 'trip-plan',
    description: 'Plan a trip day by day for my budget and time',
    steps: lines(
      'Ask me for the place, dates, budget and number of travellers.',
      'Suggest a plan for each day: morning, afternoon and evening.',
      'Give a rough cost for each day and the total.',
      'Suggest a backup for a rainy or crowded day.',
      'Do not book or pay for anything. Only show me the options.',
    ),
  },
  {
    name: 'proofread',
    description: 'Proofread text and show the changes',
    steps: lines(
      'Fix spelling, grammar and punctuation.',
      'Do not change the meaning or the style unless I ask.',
      'Show the whole corrected text.',
      'Then list the main changes briefly, with the reason for each.',
    ),
  },
  {
    name: 'compare-options',
    description: 'Compare options in a table, then recommend one',
    steps: lines(
      "Ask me for the options and what matters to me if I didn't say.",
      'Make a table: options in rows, what matters in columns.',
      'Say where each figure comes from, or that it is an estimate.',
      'Recommend one option and give the reason in two lines.',
    ),
  },
  {
    name: 'explain-simply',
    description: 'Explain a hard topic in plain words with an example',
    steps: lines(
      'Start with one sentence that sums up the idea.',
      'Explain it in plain words, or define each term you use.',
      'Give an example from everyday life.',
      'End with one short question I can use to check I understood.',
    ),
  },
]);
