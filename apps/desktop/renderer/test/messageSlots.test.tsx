import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MarkdownBlocks, Message } from '../src/messages/Message';
import { MessageToolsContext, type MessageTools } from '../src/messages/messageTools';

// What the parts of the app may draw in a reply.
const show = (tools: MessageTools, node: ReactNode) => render(<MessageToolsContext value={tools}>{node}</MessageToolsContext>);
const cite = (numbers: readonly number[]) => <sup data-testid="cite">{numbers.join()}</sup>;

describe('a reply with parts of the app in it', () => {
  it('names a page where the reply has its number, but not in code', () => {
    show({ cite }, <Message role="assistant" text={'Boxes got **dearer [2]** in May [1][3].\n\n`list[4]` stays.'} />);
    expect(screen.getAllByTestId('cite').map((el) => el.textContent)).toEqual(['2', '1', '3']);
    expect(screen.getByRole('article')).toHaveTextContent('in May 13.');
    expect(screen.getByText('list[4]')).toBeInTheDocument();
  });

  it("leaves the person's own [1] and a reply without pages as they were written", () => {
    show({ cite }, <Message role="user" text="Use row [1]" />);
    expect(screen.getByRole('article')).toHaveTextContent('Use row [1]');
    show({}, <MarkdownBlocks text="See [1]" />);
    expect(screen.getByText('See [1]')).toBeInTheDocument();
  });

  it('draws a finished block of a language it knows, in any case of letters, and shows the rest as code', () => {
    const mermaid = vi.fn((code: string) => <p data-testid="drawn">{code}</p>);
    const { container } = show({ blocks: { mermaid } }, <Message role="assistant" text={'```Mermaid\na-->b\n```\n\n```constructor\nx\n```\n\n```mermaid\nstill'} streaming />);
    expect(screen.getByTestId('drawn')).toHaveTextContent('a-->b');
    expect([...container.querySelectorAll('pre')].map((el) => el.textContent)).toEqual(['x', 'still']);
  });

  it('gives out the blocks alone, for a note on a board', () => {
    const { container } = show({}, <MarkdownBlocks text={'- Order boxes\n- Check **returns**'} />);
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });
});
