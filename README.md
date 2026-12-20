# LogStream 50K (Lite) — Zero-Jank Virtualized Terminal

A high-performance browser log inspector built in pure Vanilla HTML, CSS, and JavaScript. Renders 50,000 initial server logs plus 25 live streaming logs per second at 60 FPS while maintaining a strict cap of **60 `.log-row` DOM nodes**.

## Live Demo & Screenshot

* **Live Demo:** https://winbycode-git.github.io/logstream-50k/
* **Screenshot:**

![LogStream 50K Demo](./screenshot.png)

## Features

* **Fixed-Pool DOM Virtualization:** Pre-allocates a reusable pool of 60 `.log-row` elements positioned via `transform: translateY(...)` inside a dynamic spacer container.
* **Sticky Auto-Scroll:** Tracks the latest logs automatically and pauses immediately when the user scrolls upward, revealing a **Jump to Latest** pill button.
* **Severity Filtering & Search:** Instant filtering across `ALL`, `INFO`, `WARN`, `ERROR`, and `DEBUG` levels alongside safe DOM-node keyword/Regex highlighting (`createTextNode` + `<mark>`) and `Next` / `Previous` match jumping.

---

## README Questions

### Question 01
> **Show me how you update `.log-row` elements on scroll. Are you reusing a fixed pool of nodes or re-rendering the visible slice, and how do you guarantee it never goes above 60 nodes even if I zoom out?**

**1. Fixed Pool of 60 Recycled DOM Nodes (`nodePool` & `renderVirtualRows`)**
Instead of creating and destroying DOM nodes on scroll, `app.js` pre-allocates an array (`nodePool`) of **exactly `MAX_DOM_NODES = 60`** `.log-row` elements once at startup. On every scroll frame (`requestAnimationFrame`), `renderVirtualRows()` calculates the visible `[start, end)` slice and updates the existing 60 pooled rows in place:
* Each active slot is positioned vertically using GPU-accelerated `transform: translateY(${dataIndex * ROW_HEIGHT}px)`.
* Text content is updated via `textContent` and `document.createTextNode()` only when `node.boundIndex !== entry.id` (or when search highlighting changes), eliminating layout thrashing and XSS risks.
* Unused slots are hidden with `display: none`.

**2. Hard Cap Guarantee Even When Zoomed Out (`getVisibleRange`)**
Because `nodePool` is created once with a fixed length of `60` and `document.createElement('div')` is never called again during scrolling or resizing, `document.querySelectorAll('.log-row').length` is structurally capped at `60`. Even if the browser is zoomed out to 25% where `Math.ceil(viewportHeight / ROW_HEIGHT)` exceeds 60 rows, `getVisibleRange()` explicitly clamps `clampedCount` with `Math.min(MAX_DOM_NODES, visibleNeeded)`:

```javascript
const ROW_HEIGHT = 28;
const MAX_DOM_NODES = 60;
const OVERSCAN = 4;

function getVisibleRange(scrollTop, viewportHeight, totalCount) {
  const rawStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleNeeded = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
  const clampedCount = Math.min(MAX_DOM_NODES, visibleNeeded);
  const end = Math.min(totalCount, rawStart + clampedCount);
  const start = Math.max(0, end - clampedCount);
  return { start, end };
}

function renderVirtualRows(forceRebind = false) {
  renderScheduled = false;

  const total = filteredLogs.length;
  const { start, end } = getVisibleRange(
    viewport.scrollTop,
    viewport.clientHeight,
    total
  );

  for (let slot = 0; slot < MAX_DOM_NODES; slot++) {
    const dataIndex = start + slot;
    const node = nodePool[slot];

    if (dataIndex >= end) {
      if (node.row.style.display !== 'none') {
        node.row.style.display = 'none';
        node.boundIndex = -1;
      }
      continue;
    }

    const entry = filteredLogs[dataIndex];
    node.row.style.display = 'flex';
    node.row.style.transform = `translateY(${dataIndex * ROW_HEIGHT}px)`;

    if (forceRebind || node.boundIndex !== entry.id) {
      node.boundIndex = entry.id;
      node.idSpan.textContent = `#${entry.id}`;
      node.timeSpan.textContent = entry.time;
      node.levelSpan.textContent = entry.level;
      node.levelSpan.className = `col-level level-${entry.level}`;
      node.serviceSpan.textContent = entry.service;
      renderHighlightedText(node.msgSpan, entry.message);
    }
  }
}
```

---

### Question 02
> **While 25 new logs are coming in every second, how does your code know the difference between me scrolling up and your own auto-scroll? Also, how does "Next Match" figure out the exact `scrollTop` when a level filter is turned on?**

**1. Distinguishing User Scroll-Up from Programmatic Auto-Scroll (`scrollToBottom` & `viewport` scroll listener)**
Whenever `appendIncomingLogs()` pins the viewport to the bottom, `scrollToBottom()` sets a boolean guard (`isProgrammaticScroll = true`) before mutating `viewport.scrollTop`, and resets it on the next animation frame. Inside the `scroll` event handler:
* If `isProgrammaticScroll` is `true`, the scroll event is ignored for auto-scroll state changes.
* If `isProgrammaticScroll` is `false` (meaning the user scrolled via mouse wheel, trackpad, or scrollbar) and `currentTop < lastKnownScrollTop` while more than 2 rows away from the bottom, `setAutoScroll(false)` immediately pauses auto-scroll and shows the **Jump to Latest** button.

```javascript
function scrollToBottom() {
  isProgrammaticScroll = true;
  viewport.scrollTop = spacer.offsetHeight;
  lastKnownScrollTop = viewport.scrollTop;
  requestAnimationFrame(() => {
    isProgrammaticScroll = false;
  });
}

viewport.addEventListener('scroll', () => {
  const currentTop = viewport.scrollTop;

  if (!isProgrammaticScroll) {
    const distanceFromBottom =
      viewport.scrollHeight - viewport.clientHeight - currentTop;

    if (currentTop < lastKnownScrollTop && distanceFromBottom > ROW_HEIGHT * 2) {
      setAutoScroll(false);
    } else if (distanceFromBottom <= ROW_HEIGHT) {
      setAutoScroll(true);
    }
  }

  lastKnownScrollTop = currentTop;
  scheduleRender(false);
});
```

**2. Computing Exact `scrollTop` for "Next Match" with Active Level Filters (`rebuildFilteredAndMatches` & `jumpToMatch`)**
Instead of storing indices from `allLogs`, `matchIndices` stores **indices into `filteredLogs`** (the active filtered view). When a level filter (such as `ERROR`) is active, `rebuildFilteredAndMatches()` records `const filteredPos = filteredLogs.length` at the exact moment each matching row is pushed into `filteredLogs`. Because every rendered row has a fixed height of `ROW_HEIGHT` (`28px`), `jumpToMatch()` multiplies `matchIndices[currentMatchCursor]` by `ROW_HEIGHT` and centers it inside `viewport.clientHeight`:

```javascript
function rebuildFilteredAndMatches() {
  compileSearchMatcher();
  filteredLogs = [];
  matchIndices = [];

  for (let i = 0; i < allLogs.length; i++) {
    const entry = allLogs[i];
    if (matchesLog(entry)) {
      const filteredPos = filteredLogs.length;
      filteredLogs.push(entry);
      if (compiledRegex && matchesSearch(entry)) {
        matchIndices.push(filteredPos);
      }
    }
  }
}

function jumpToMatch(direction) {
  if (matchIndices.length === 0) return;

  currentMatchCursor =
    (currentMatchCursor + direction + matchIndices.length) % matchIndices.length;

  const targetFilteredIndex = matchIndices[currentMatchCursor];
  const targetScrollTop = Math.max(
    0,
    targetFilteredIndex * ROW_HEIGHT - viewport.clientHeight / 2 + ROW_HEIGHT / 2
  );

  setAutoScroll(false);
  isProgrammaticScroll = true;
  viewport.scrollTop = targetScrollTop;
  lastKnownScrollTop = viewport.scrollTop;
  requestAnimationFrame(() => {
    isProgrammaticScroll = false;
  });

  updateStats();
  scheduleRender(true);
}
```
