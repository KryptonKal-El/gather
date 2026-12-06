# List links: `https://gatherlists.com/app/list/{listId}` (2026-12-06)

Share invite emails link to `https://gatherlists.com/app/list/{listId}`. The path is covered
by the `/app/*` universal link rule, so on a phone with the app it opens iOS; elsewhere it
opens the web app.

- **iOS:** `GatherListsApp.handleUniversalLink` turns it into `notificationService.pendingListId`,
  the same hand-off pushes and `gatherlists://list/{id}` use.
- **Web:** `useListLink` opens the list and rewrites the URL back to `/app`.

## The list may not be on the device yet

An invite link can be tapped before the shared list has reached the app (stale cache, realtime
missed the `list_shares` insert while backgrounded). Both sides keep the link pending until the
list shows up. iOS also refetches a few times (`ListBrowserView.waitForLinkedList`) and shows
a toast if it never appears, e.g. signed in with a different email.

## Last-list restore races the link on a cold start

`navigateToList` empties the path and appends 0.1s later. On a cold start (or the first time the
Lists tab is created) the `activeListId` restore handler fires inside that window, sees an empty
path and pushes the last-viewed list on top of the linked one. `hasRequestedLinkedList` turns
restore off for good once any link or notification has asked for a list. Guarding only on
"a link is still pending" is not enough. Always test links against a terminated app.

Before this, the email linked to bare `/app` and iOS ignored `https` URLs in `onOpenURL`, so an
invite always landed on the last-viewed list.

## Universal links only work from a real tap

`xcrun simctl openurl <device> "https://gatherlists.com/app/list/<id>"` routes straight to the
app (checked on the iOS 27 simulator); pasting the URL into Safari's address bar does not.
Email click tracking (Resend) would also break it by wrapping the link in a redirect.
