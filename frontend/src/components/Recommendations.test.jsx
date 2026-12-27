// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissRecommendation, fetchPodcast, getJob, getRecommendations } from '../api/client';
import Recommendations from './Recommendations';

vi.mock('../api/client', () => ({
  dismissRecommendation: vi.fn(),
  fetchPodcast: vi.fn(),
  getJob: vi.fn(),
  getRecommendations: vi.fn(),
  jobEventsUrl: vi.fn(),
}));

const because = { id: 1, title: 'Inflation' };
const FOUND = {
  likes: 1,
  job_id: null,
  episodes: [
    { key: '3:g1', podcast_id: 3, podcast_title: 'Econ Hour', guid: 'g1', title: 'Rates', date: null, description: '', because },
  ],
  podcasts: [
    { key: 'https://x/f', feed_url: 'https://x/f', name: 'Money Talk', guid: 'g 2', title: 'Prices', description: '', because },
  ],
};

const Address = () => {
  const { pathname, search } = useLocation();
  return <p data-testid="address">{pathname + search}</p>;
};
const show = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<Recommendations />} />
        <Route path="*" element={<Address />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  getRecommendations.mockResolvedValue(FOUND);
  dismissRecommendation.mockResolvedValue({});
  fetchPodcast.mockResolvedValue({});
});
afterEach(cleanup);

describe('Recommendations', () => {
  it('shows nothing before a first like', async () => {
    getRecommendations.mockResolvedValue({ ...FOUND, likes: 0 });
    const { container } = show();
    await waitFor(() => expect(getRecommendations).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('adds an episode, which leaves the list', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Add episode: Rates' }));
    expect(fetchPodcast).toHaveBeenCalledWith(3, { episode_guids: ['g1'] });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add episode: Rates' })).toBeNull());
    expect(dismissRecommendation).toHaveBeenCalledWith('3:g1');
  });

  it('dismisses a podcast', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Not interested: Money Talk' }));
    await waitFor(() => expect(screen.queryByText('Money Talk')).toBeNull());
    expect(fetchPodcast).not.toHaveBeenCalled();
  });

  it('opens a podcast’s preview on the episode that led to it', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Preview podcast: Money Talk' }));
    expect(screen.getByTestId('address').textContent).toBe('/add?feed=https%3A%2F%2Fx%2Ff&episode=g+2');
  });

  it('waits for the job, then loads what it found', async () => {
    getRecommendations.mockResolvedValueOnce({ likes: 1, job_id: 'j', episodes: [], podcasts: [] });
    getJob.mockResolvedValue({ id: 'j', status: 'completed' });
    show();
    expect(await screen.findByText('Money Talk')).toBeTruthy();
    expect(getRecommendations).toHaveBeenCalledTimes(2);
  });
});
