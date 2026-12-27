// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dislikeEpisode, likeEpisode, unlikeEpisode } from '../api/client';
import EpisodeRating from './EpisodeRating';

vi.mock('../api/client', () => ({ dislikeEpisode: vi.fn(), likeEpisode: vi.fn(), unlikeEpisode: vi.fn() }));

const EPISODE = { id: 7, title: 'Inflation', liked: false };
const button = (name) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  for (const call of [dislikeEpisode, likeEpisode, unlikeEpisode]) call.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('EpisodeRating', () => {
  it('likes, then takes the like back', async () => {
    const onRated = vi.fn();
    render(<EpisodeRating episode={EPISODE} onRated={onRated} />);
    expect(button('Like').getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(button('Like'));
    await waitFor(() => expect(button('Like').getAttribute('aria-pressed')).toBe('true'));
    expect(likeEpisode).toHaveBeenCalledWith(7);
    await userEvent.click(button('Like'));
    await waitFor(() => expect(unlikeEpisode).toHaveBeenCalledWith(7));
    expect(onRated).toHaveBeenCalledTimes(2);
  });

  it('dislikes only once confirmed', async () => {
    const onDisliked = vi.fn();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<EpisodeRating episode={EPISODE} onDisliked={onDisliked} />);
    await userEvent.click(button('Dislike'));
    expect(dislikeEpisode).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await userEvent.click(button('Dislike'));
    await waitFor(() => expect(onDisliked).toHaveBeenCalled());
    expect(dislikeEpisode).toHaveBeenCalledWith(7);
  });

  it('says why a like failed and stays unliked', async () => {
    likeEpisode.mockRejectedValue(new Error('Server down'));
    render(<EpisodeRating episode={EPISODE} />);
    await userEvent.click(button('Like'));
    expect((await screen.findByRole('alert')).textContent).toBe('Server down');
    expect(button('Like').getAttribute('aria-pressed')).toBe('false');
  });
});
