/** Added to one message when the person asks for research with sources. */
export const RESEARCH_NOTE = [
  'The person asked for research with sources for this message.',
  'Search the web with web_research__search, trying more than one wording, then read at least three pages from different sites with web_research__read_pages before you answer.',
  'After each fact, cite the page it came from by the number that page got when you read it, like [1] or [2][3]. Never cite a page you did not read or a number you were not given.',
  'Where pages disagree, say so. End with what you could not find out or are not sure of. If you did not find an answer, say that plainly.',
].join(' ');
