(() => {
  const ROW_HEIGHT = 28;
  const MAX_DOM_NODES = 60;
  const OVERSCAN = 4;

  const viewport = document.getElementById('viewport');
  const spacer = document.getElementById('spacer');
  const poolContainer = document.getElementById('pool-container');
  const searchInput = document.getElementById('search-input');
  const regexCheckbox = document.getElementById('regex-mode');
  const matchCounter = document.getElementById('match-counter');
  const prevMatchBtn = document.getElementById('prev-match');
  const nextMatchBtn = document.getElementById('next-match');
  const streamToggleBtn = document.getElementById('stream-toggle');
  const jumpLatestBtn = document.getElementById('jump-latest');
  const brandEl = document.querySelector('.brand');
  const filterBtns = document.querySelectorAll('.filter-btn');

  const statTotalEl = document.getElementById('stat-total');
  const statFilteredEl = document.getElementById('stat-filtered');
  const statDomEl = document.getElementById('stat-dom');

  let allLogs = [];
  let filteredLogs = [];
  let activeLevel = 'ALL';
  let searchQuery = '';
  let useRegex = false;
  let compiledRegex = null;

  let matchIndices = [];
  let currentMatchCursor = -1;

  let isAutoScroll = true;
  let isProgrammaticScroll = false;
  let lastKnownScrollTop = 0;
  let isStreaming = true;
  let stopStreamFn = null;
  let renderScheduled = false;

  const nodePool = [];
  for (let i = 0; i < MAX_DOM_NODES; i++) {
    const row = document.createElement('div');
    row.className = 'log-row';
    row.style.display = 'none';

    const idSpan = document.createElement('span');
    idSpan.className = 'col-id';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'col-time';

    const levelSpan = document.createElement('span');
    levelSpan.className = 'col-level';

    const serviceSpan = document.createElement('span');
    serviceSpan.className = 'col-service';

    const msgSpan = document.createElement('span');
    msgSpan.className = 'col-msg';

    row.append(idSpan, timeSpan, levelSpan, serviceSpan, msgSpan);
    poolContainer.appendChild(row);

    nodePool.push({
      row,
      idSpan,
      timeSpan,
      levelSpan,
      serviceSpan,
      msgSpan,
      boundIndex: -1
    });
  }

  function compileSearchMatcher() {
    compiledRegex = null;
    searchInput.classList.remove('invalid');

    if (!searchQuery) return true;

    if (useRegex) {
      try {
        compiledRegex = new RegExp(searchQuery, 'gi');
        return true;
      } catch {
        searchInput.classList.add('invalid');
        return false;
      }
    }

    const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    compiledRegex = new RegExp(escaped, 'gi');
    return true;
  }

  function matchesLog(entry) {
    if (activeLevel !== 'ALL' && entry.level !== activeLevel) {
      return false;
    }
    return true;
  }

  function matchesSearch(entry) {
    if (!compiledRegex) return false;
    compiledRegex.lastIndex = 0;
    return compiledRegex.test(entry.message) || compiledRegex.test(entry.service);
  }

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

    currentMatchCursor = matchIndices.length > 0 ? 0 : -1;
    updateSpacerHeight();
    updateStats();
    scheduleRender(true);
  }

  function appendIncomingLogs(newBatch) {
    for (let i = 0; i < newBatch.length; i++) {
      const entry = newBatch[i];
      allLogs.push(entry);

      if (matchesLog(entry)) {
        const filteredPos = filteredLogs.length;
        filteredLogs.push(entry);
        if (compiledRegex && matchesSearch(entry)) {
          matchIndices.push(filteredPos);
          if (currentMatchCursor === -1) {
            currentMatchCursor = 0;
          }
        }
      }
    }

    updateSpacerHeight();
    updateStats();

    if (isAutoScroll) {
      scrollToBottom();
    }

    scheduleRender(false);
  }

  function updateSpacerHeight() {
    spacer.style.height = `${filteredLogs.length * ROW_HEIGHT}px`;
  }

  function updateStats() {
    statTotalEl.textContent = allLogs.length.toLocaleString();
    statFilteredEl.textContent = filteredLogs.length.toLocaleString();
    if (matchIndices.length === 0) {
      matchCounter.textContent = '0 / 0';
    } else {
      matchCounter.textContent = `${currentMatchCursor + 1} / ${matchIndices.length}`;
    }
  }

  function scrollToBottom() {
    isProgrammaticScroll = true;
    viewport.scrollTop = spacer.offsetHeight;
    lastKnownScrollTop = viewport.scrollTop;
    requestAnimationFrame(() => {
      isProgrammaticScroll = false;
    });
  }

  function setAutoScroll(enabled) {
    isAutoScroll = enabled;
    jumpLatestBtn.classList.toggle('hidden', enabled);
  }

  function getVisibleRange(scrollTop, viewportHeight, totalCount) {
    const rawStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const visibleNeeded = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
    const clampedCount = Math.min(MAX_DOM_NODES, visibleNeeded);
    const end = Math.min(totalCount, rawStart + clampedCount);
    const start = Math.max(0, end - clampedCount);
    return { start, end };
  }

  function renderHighlightedText(container, text) {
    container.textContent = '';
    if (!compiledRegex) {
      container.textContent = text;
      return;
    }

    compiledRegex.lastIndex = 0;
    let lastIdx = 0;
    let match;

    while ((match = compiledRegex.exec(text)) !== null) {
      if (match[0].length === 0) {
        compiledRegex.lastIndex++;
        continue;
      }
      if (match.index > lastIdx) {
        container.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
      }
      const mark = document.createElement('mark');
      mark.textContent = match[0];
      container.appendChild(mark);
      lastIdx = match.index + match[0].length;
    }

    if (lastIdx < text.length) {
      container.appendChild(document.createTextNode(text.slice(lastIdx)));
    }
  }

  function renderVirtualRows(forceRebind = false) {
    renderScheduled = false;

    const total = filteredLogs.length;
    const { start, end } = getVisibleRange(
      viewport.scrollTop,
      viewport.clientHeight,
      total
    );

    const activeMatchFilteredIndex =
      currentMatchCursor >= 0 ? matchIndices[currentMatchCursor] : -1;

    let activeNodesCount = 0;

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

      activeNodesCount++;
      const entry = filteredLogs[dataIndex];

      if (node.row.style.display === 'none') {
        node.row.style.display = 'flex';
      }

      node.row.style.transform = `translateY(${dataIndex * ROW_HEIGHT}px)`;
      node.row.classList.toggle('active-match', dataIndex === activeMatchFilteredIndex);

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

    statDomEl.textContent = String(activeNodesCount);
  }

  function scheduleRender(forceRebind = false) {
    if (renderScheduled && !forceRebind) return;
    renderScheduled = true;
    requestAnimationFrame(() => renderVirtualRows(forceRebind));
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

  window.addEventListener('resize', () => scheduleRender(false));

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      filterBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeLevel = btn.dataset.level;
      rebuildFilteredAndMatches();
      if (isAutoScroll) scrollToBottom();
    });
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim();
    rebuildFilteredAndMatches();
  });

  regexCheckbox.addEventListener('change', () => {
    useRegex = regexCheckbox.checked;
    rebuildFilteredAndMatches();
  });

  nextMatchBtn.addEventListener('click', () => jumpToMatch(1));
  prevMatchBtn.addEventListener('click', () => jumpToMatch(-1));

  jumpLatestBtn.addEventListener('click', () => {
    setAutoScroll(true);
    scrollToBottom();
    scheduleRender(false);
  });

  streamToggleBtn.addEventListener('click', () => {
    if (isStreaming) {
      if (stopStreamFn) stopStreamFn();
      isStreaming = false;
      streamToggleBtn.textContent = 'Resume Stream';
      brandEl.classList.add('paused');
    } else {
      stopStreamFn = window.LogGenerator.startStream(appendIncomingLogs, 25);
      isStreaming = true;
      streamToggleBtn.textContent = 'Pause Stream';
      brandEl.classList.remove('paused');
    }
  });

  allLogs = window.LogGenerator.generateInitialBatch(50000);
  rebuildFilteredAndMatches();
  scrollToBottom();
  renderVirtualRows(true);
  stopStreamFn = window.LogGenerator.startStream(appendIncomingLogs, 25);
})();
