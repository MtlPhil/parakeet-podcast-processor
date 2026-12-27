// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Menu, { MenuItem } from './Menu';

afterEach(cleanup);

const renderMenu = (onEdit = vi.fn()) =>
  render(
    <div>
      <p>Outside</p>
      <Menu>
        {(close) => (
          <MenuItem
            onClick={() => {
              close();
              onEdit();
            }}
          >
            Edit
          </MenuItem>
        )}
      </Menu>
    </div>
  );

describe('Menu', () => {
  it('opens on its button and closes after an action', async () => {
    const onEdit = vi.fn();
    renderMenu(onEdit);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('closes on Escape, giving focus back to its button', async () => {
    renderMenu();
    const more = screen.getByRole('button', { name: 'More' });
    await userEvent.click(more);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('closes on a click outside it', async () => {
    renderMenu();
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(screen.getByText('Outside'));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});
