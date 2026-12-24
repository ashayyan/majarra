import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import en from '../src/i18n/en.json' with { type: 'json' };
import { EmptyNote, LoadError } from '../src/states/Blocks';
import { CloseButton } from '../src/states/CloseButton';
import { ViewHead } from '../src/states/ViewHead';

describe('the parts every screen shares', () => {
  it('has the way back before the title, and what the screen can do after it', async () => {
    const onBack = vi.fn();
    render(<ViewHead titleId="x" title="Routines" intro="What runs by itself." onBack={onBack} actions={<button type="button">New routine</button>} />);
    const back = screen.getByRole('button', { name: en.connBack });
    const title = screen.getByRole('heading', { level: 2, name: 'Routines' });
    const action = screen.getByRole('button', { name: 'New routine' });
    expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(back).toHaveAttribute('aria-keyshortcuts', 'Escape');
    expect(title).toHaveAttribute('id', 'x');
    await userEvent.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('closes with a cross named Close', async () => {
    const onClose = vi.fn();
    render(<CloseButton onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: en.memoryClose }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('says what could not be read as an alert, with one button that tries again', async () => {
    const onRetry = vi.fn();
    render(<LoadError onRetry={onRetry}>We could not load your routines.</LoadError>);
    expect(screen.getByRole('alert')).toHaveTextContent('We could not load your routines.');
    await userEvent.click(screen.getByRole('button', { name: en.retry }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('says what will come in an empty place, and can offer the way to begin', () => {
    render(
      <EmptyNote icon="time" action={<button type="button">New routine</button>}>
        Nothing yet.
      </EmptyNote>,
    );
    expect(screen.getByText('Nothing yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New routine' })).toBeInTheDocument();
  });
});
