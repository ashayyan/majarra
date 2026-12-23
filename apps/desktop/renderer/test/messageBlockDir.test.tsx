import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Message } from '../src/messages/Message';

// A reply or a message may be in any language: each block takes its direction from its own text,
// and code inside it always reads left to right.

const renderText = (text: string) => render(<Message role="assistant" text={text} />);

describe('Message block direction', () => {
  it('leaves the direction of each heading, paragraph, list and table to its own text', () => {
    const { container } = renderText('## Plan\n\nThe steps.\n\n- speed\n\n1. ship\n\n| a | b |\n| - | - |\n| 1 | 2 |');
    for (const block of ['.msg-heading', 'p.msg-paragraph', 'ul.msg-list', 'ol.msg-list', '.msg-table']) {
      expect(container.querySelector(block), block).toHaveAttribute('dir', 'auto');
    }
  });

  it('leaves the direction of each line in a paragraph to that line', () => {
    const { container } = renderText('مرحبا\nHello');
    const lines = [...container.querySelectorAll('.msg-line')];
    expect(lines.map((line) => line.textContent)).toEqual(['مرحبا', 'Hello']);
    for (const line of lines) expect(line).toHaveAttribute('dir', 'auto');
  });

  it('keeps inline code left to right inside its block', () => {
    const { container } = renderText('- Run `pnpm test` first');
    expect(container.querySelector('li code')).toHaveAttribute('dir', 'ltr');
    expect(container.querySelector('li')?.textContent).toBe('Run pnpm test first');
  });
});
