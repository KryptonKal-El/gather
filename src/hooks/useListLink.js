import { useEffect, useRef } from 'react';

const LIST_LINK_PATTERN = /^\/app\/list\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/**
 * Reads the list id out of a list link path such as `/app/list/{listId}`.
 * @param {string} pathname - The URL path to inspect.
 * @returns {string|null} The lowercased list id, or null when the path is not a list link.
 */
export const parseListLink = (pathname) => pathname.match(LIST_LINK_PATTERN)?.[1].toLowerCase() ?? null;

/**
 * Opens the list named by a `/app/list/{listId}` link (used by share invite emails).
 * A list that was only just shared may not have loaded yet, so the link stays pending
 * until that list shows up in `lists`.
 * @param {Array<{ id: string }>} lists - The lists currently available to the user.
 * @param {(listId: string) => void} onOpenList - Called once with the linked list's id.
 */
export const useListLink = (lists, onOpenList) => {
  const pendingListIdRef = useRef(parseListLink(window.location.pathname));

  useEffect(() => {
    const pendingListId = pendingListIdRef.current;
    if (!pendingListId) return;
    const linkedList = lists.find((list) => list.id.toLowerCase() === pendingListId);
    if (!linkedList) return;
    pendingListIdRef.current = null;
    window.history.replaceState(window.history.state, '', '/app');
    onOpenList(linkedList.id);
  }, [lists, onOpenList]);
};
