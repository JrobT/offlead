import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

afterEach(cleanup);

describe('ConfirmDialog (M8)', () => {
  function open() {
    render(
      <ConfirmDialog
        isOpen
        onOpenChange={vi.fn()}
        title="End the walk early?"
        body="You're 30% of the way round. Ending now saves the walk as it is."
        keepLabel="Keep walking"
        confirmLabel="End walk"
        onConfirm={vi.fn()}
      />,
    );
    return screen.getByRole('alertdialog');
  }

  it('is named by its title and described by its body, so the body is spoken on opening', () => {
    const dialog = open();
    expect(dialog.getAttribute('aria-label')).toBe('End the walk early?');
    const described = dialog.getAttribute('aria-describedby');
    expect(described).toBeTruthy();
    expect(document.getElementById(described as string)?.textContent).toBe(
      "You're 30% of the way round. Ending now saves the walk as it is.",
    );
  });

  it('puts focus on the safe choice, so Enter cannot end the walk by accident', () => {
    open();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep walking' }));
  });
});
