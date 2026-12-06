// Runs the scan queue: one scan window, one account page at a time.
//
// Robustness:
//  - the scan runs in its own window, so working in other windows does not hide it
//  - a watchdog (chrome.alarms, which survives the service worker being stopped) moves on when
//    a page never answers: a login or consent page, a crash, or a page that never loaded
//  - progress heartbeats from the page are stored, so the dashboard shows live counts
importScripts('lib/urls.js');

const getQ = async () => (await chrome.storage.local.get('sm_queue')).sm_queue || null;
const setQ = (q) => chrome.storage.local.set({ sm_queue: q });
const sleep = (ms) => new Promise((r) => setTimeout(r, globalThis.__SM_FAST ? 0 : ms));
const WATCHDOG = 'sm-watchdog';
const SILENT_LIMIT_MS = 3 * 60000; // no word from the page for this long: give up on it

async function startQueue(accounts, days) {
  const jobs = [];
  for (const a of accounts) {
    const p = SMUrls.parse(a.url);
    if (p.ok) for (const url of p.jobs) jobs.push({ key: a.key || p.key, platform: p.platform, url });
  }
  if (!jobs.length) return { ok: false, error: 'Add at least one account link first.' };
  let windowId = null, tabId = null;
  try {
    const win = await chrome.windows.create({ url: jobs[0].url, focused: true, type: 'normal', width: 1280, height: 900 });
    windowId = win.id; tabId = win.tabs && win.tabs[0] && win.tabs[0].id;
  } catch (e) {
    const tab = await chrome.tabs.create({ url: jobs[0].url, active: true });
    tabId = tab.id;
  }
  const now = Date.now();
  await setQ({ running: true, jobs, idx: 0, tabId, windowId, days, results: [], startedAt: now, jobStartedAt: now, lastBeat: now, progress: 0, paused: false });
  await chrome.alarms.create(WATCHDOG, { periodInMinutes: 0.5 });
  return { ok: true, count: jobs.length };
}

async function finishQueue(q, aborted) {
  q.running = false;
  if (aborted) q.aborted = true;
  q.finishedAt = Date.now();
  await setQ(q);
  await chrome.alarms.clear(WATCHDOG);
  try { if (q.windowId != null) await chrome.windows.remove(q.windowId); else await chrome.tabs.remove(q.tabId); } catch (e) {}
}

async function advance(q, msg) {
  const job = q.jobs[q.idx];
  if (q.stopping) {
    q.results.push({ key: job.key, url: job.url, ok: !!msg.ok, error: msg.error || null, count: msg.count || 0, at: Date.now() });
    return finishQueue(q, true);
  }
  // A YouTube channel without a Shorts or Live tab lands on another tab; that is not a failure.
  const soft = !msg.ok && job.platform === 'youtube' && /Videos, Shorts or Live/.test(msg.error || '');
  q.results.push({ key: job.key, url: job.url, ok: !!msg.ok, soft, error: msg.error || null, count: msg.count || 0, at: Date.now() });
  q.idx++;
  q.progress = 0; q.paused = false;
  if (q.idx >= q.jobs.length) return finishQueue(q, false);
  const now = Date.now();
  q.jobStartedAt = now; q.lastBeat = now;
  await setQ(q);
  await sleep(1500 + Math.round(Math.random() * 1500)); // a short, uneven pause between pages
  try { await chrome.tabs.update(q.tabId, { url: q.jobs[q.idx].url }); }
  catch (e) { await finishQueue(q, true); }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const q = await getQ();
    const fromQueueTab = q && q.running && sender.tab && sender.tab.id === q.tabId;
    if (msg.type === 'SM_HELLO') {
      if (fromQueueTab) { q.lastBeat = Date.now(); await setQ(q); }
      sendResponse(fromQueueTab ? { autostart: true, days: q.days, key: q.jobs[q.idx].key } : { autostart: false });
    } else if (msg.type === 'SM_PROGRESS') {
      if (fromQueueTab) {
        // stored at most every few seconds; enough for a live count without hammering storage
        const now = Date.now();
        if (now - (q.lastBeat || 0) > 3000 || !!msg.paused !== !!q.paused) {
          q.lastBeat = now; q.progress = msg.count || 0; q.paused = !!msg.paused;
          await setQ(q);
        }
      }
      sendResponse({ ok: true });
    } else if (msg.type === 'SM_DONE') {
      if (fromQueueTab) await advance(q, msg);
      sendResponse({ ok: true });
    } else if (msg.type === 'SM_QUEUE_START') {
      if (q && q.running) sendResponse({ ok: false, error: 'A scan is already running.' });
      else sendResponse(await startQueue(msg.accounts || [], msg.days || 90));
    } else if (msg.type === 'SM_QUEUE_STOP') {
      if (q && q.running) {
        q.stopping = true;
        await setQ(q);
        try { await chrome.tabs.sendMessage(q.tabId, { type: 'SM_STOP' }); } catch (e) {}
        await sleep(1500); // let the page save what it has read
        const q2 = await getQ();
        if (q2 && q2.running) await finishQueue(q2, true);
      }
      sendResponse({ ok: true });
    } else if (msg.type === 'SM_QUEUE_FOCUS') {
      if (q && q.running) {
        try { if (q.windowId != null) await chrome.windows.update(q.windowId, { focused: true, state: 'normal' }); } catch (e) {}
        try { await chrome.tabs.update(q.tabId, { active: true }); } catch (e) {}
      }
      sendResponse({ ok: true });
    } else {
      sendResponse({});
    }
  })().catch((e) => { try { sendResponse({ ok: false, error: String((e && e.message) || e) }); } catch (_) {} });
  return true;
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== WATCHDOG) return;
  const q = await getQ();
  if (!q || !q.running) { await chrome.alarms.clear(WATCHDOG); return; }
  try { await chrome.tabs.get(q.tabId); } catch (e) { await finishQueue(q, true); return; }
  if (q.paused) return; // the page is alive and waiting to be brought to the front
  if (Date.now() - (q.lastBeat || q.jobStartedAt) > SILENT_LIMIT_MS) {
    let where = '';
    try { const t = await chrome.tabs.get(q.tabId); where = t.url ? new URL(t.url).hostname + new URL(t.url).pathname : ''; } catch (e) {}
    await advance(q, { ok: false, error: `The page did not respond for 3 minutes${where ? ' (it showed ' + where + ')' : ''}. Check you are logged in, then scan this account again.` });
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const q = await getQ();
  if (q && q.running && q.tabId === tabId) await finishQueue(q, true);
});
