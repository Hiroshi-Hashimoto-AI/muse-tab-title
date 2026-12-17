# Muse Tab Title

Chrome extension for Hiroshi's own use: shows the current Muse chat's title in the browser tab.

## Problem
Every Muse tab is titled "Chat — Rio", so several open chats cannot be told apart in the tab bar (see the screenshot that motivated this: three identical tabs on muse.ai/thread/new and chat pages).

## Behaviour
- On a chat page (`muse.ai/thread/<uuid>`), the tab title becomes that chat's title.
- Follows SPA navigation, chat renames, and Muse re-setting its own title (a MutationObserver on the `<title>` element re-applies ours).
- On pages where no chat title can be determined (including `/thread/new`), Muse's own title is kept/restored.
- Display only: it reads the sidebar/header DOM and writes `document.title`. It does not modify chat data.

## How the current chat is found
Layered, first hit wins — see the header comment in `content.js`:
A. a main-pane title element matching a sidebar row title,
A2. the main-pane top-bar title read directly (top strip, right of the chat bar),
B. a sidebar row with explicit active marking,
C. the one sidebar row whose computed background differs from the majority,
D. the one sidebar row whose class set is the majority set plus extra token(s),
E. the per-chat-ID cache (memory + `localStorage`): titles learned while the chat bar was open are reused for the same chat ID.

v0.2.0: closing the chat bar removes the sidebar rows from the DOM, which made v0.1.x fall back to Muse's own title ("Muse"). A2 + E cover that case, and a title already shown for the current chat is no longer reverted when detection temporarily fails.

If none hits on an open chat, the content script logs an `[MTT]` row dump (title / class / background / aria attributes for each sidebar row) to the page console once per distinct state, for diagnosis.

## Files
- `manifest.json` — MV3, matches `https://muse.ai/*` and `https://*.muse.ai/*`, no permissions beyond the content script.
- `content.js` — all logic.
