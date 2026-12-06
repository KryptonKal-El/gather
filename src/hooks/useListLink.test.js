import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseListLink, useListLink } from './useListLink.js';

const LIST_ID = '3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c';

describe('parseListLink', () => {
  it('returns the list id from a list link', () => {
    expect(parseListLink(`/app/list/${LIST_ID}`)).toBe(LIST_ID);
  });

  it('lowercases the id and tolerates a trailing slash', () => {
    expect(parseListLink(`/app/list/${LIST_ID.toUpperCase()}/`)).toBe(LIST_ID);
  });

  it('returns null for other paths', () => {
    expect(parseListLink('/app')).toBeNull();
    expect(parseListLink('/app/list/not-a-uuid')).toBeNull();
    expect(parseListLink('/app/oauth/consent')).toBeNull();
  });
});

describe('useListLink', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('opens the linked list once it is available', () => {
    window.history.replaceState(null, '', `/app/list/${LIST_ID}`);
    const onOpenList = vi.fn();
    renderHook(() => useListLink([{ id: 'other' }, { id: LIST_ID }], onOpenList));

    expect(onOpenList).toHaveBeenCalledExactlyOnceWith(LIST_ID);
    expect(window.location.pathname).toBe('/app');
  });

  it('waits for a list that has not loaded yet', () => {
    window.history.replaceState(null, '', `/app/list/${LIST_ID}`);
    const onOpenList = vi.fn();
    const { rerender } = renderHook(({ lists }) => useListLink(lists, onOpenList), {
      initialProps: { lists: [{ id: 'other' }] },
    });
    expect(onOpenList).not.toHaveBeenCalled();

    rerender({ lists: [{ id: 'other' }, { id: LIST_ID }] });
    expect(onOpenList).toHaveBeenCalledExactlyOnceWith(LIST_ID);
  });

  it('does nothing when the page was not opened from a list link', () => {
    window.history.replaceState(null, '', '/app');
    const onOpenList = vi.fn();
    renderHook(() => useListLink([{ id: LIST_ID }], onOpenList));

    expect(onOpenList).not.toHaveBeenCalled();
  });
});
