# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

"Smart Highlighter" is a Chrome Extension (Manifest V3) that lets users highlight text on any webpage and persists those highlights across visits using `chrome.storage.local`.

## Loading / Testing

There is no build step. Load the extension directly in Chrome:

1. Go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this directory

After code changes, click the **refresh** icon on the extension card in `chrome://extensions`. Content script changes also require refreshing the target tab.

## Architecture

The extension has three runtime contexts that communicate only through `chrome.storage.local`:

- **`content.js`** — injected into every page at `document_idle`. Handles two responsibilities:
  1. `mouseup` listener: wraps selected text in a `<span class="highlighted">`, then appends the text string to the `chrome.storage.local` array keyed by `window.location.href`.
  2. `load` listener: reads saved strings from storage and reapplies highlights by doing a raw `document.body.innerHTML` string replacement (fragile — breaks event listeners and can corrupt HTML if the text contains special characters).

- **`popup.js`** / **`popup.html`** — runs in the extension popup. Queries the active tab's URL, reads its highlight array from storage, and renders each string as a `<li>`.

- **`background.js`** — service worker; currently only logs on install. Any cross-tab coordination or storage housekeeping would go here.

## Key Constraints

- Storage is keyed by the full URL (`window.location.href`). Query-string or hash changes in SPAs produce separate storage keys with no deduplication.
- `popup.html` references `styles.css` which does not exist yet — add it before shipping UI changes.
- The `innerHTML` replacement in the load listener does not handle overlapping highlights, HTML entities, or text that spans element boundaries.
