import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MajarraMark } from '../../src/sprites';

describe('MajarraMark', () => {
  it('renders a decorative, static color mark by default', () => {
    const { container } = render(<MajarraMark />);
    const mark = container.querySelector('svg');
    expect(mark).toHaveAttribute('width', '24');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark).toHaveAttribute('focusable', 'false');
    expect(mark).not.toHaveAttribute('data-animated');
    expect(mark?.querySelector('path')).toHaveAttribute('stroke', 'var(--mark-sweep)');
    expect(mark?.querySelector('circle')).toHaveAttribute('fill', 'var(--mark-core)');
  });

  it('preserves its geometry at both size extremes and can opt into motion', () => {
    const { container, rerender } = render(<MajarraMark size={16} />);
    const mark = container.querySelector('svg');
    expect(mark).toHaveAttribute('width', '16');
    expect(mark).toHaveAttribute('height', '16');
    rerender(<MajarraMark size={256} animated variant="mono" className="custom" />);
    expect(mark).toHaveAttribute('width', '256');
    expect(mark).toHaveAttribute('height', '256');
    expect(mark).toHaveAttribute('viewBox', '0 0 64 64');
    expect(mark).toHaveClass('majarra-mark', 'custom');
    expect(mark).toHaveAttribute('data-animated', 'true');
    expect(mark?.querySelector('path')).toHaveAttribute('stroke', 'currentColor');
    expect(mark?.querySelector('circle')).toHaveAttribute('fill', 'currentColor');
  });
});
