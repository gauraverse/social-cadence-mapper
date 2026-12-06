const FILES = ['lib/urls.js', 'content/common.js', 'content/youtube.js', 'content/instagram.js', 'content/linkedin.js', 'content/facebook.js', 'content/main.js'];
const $ = (id) => document.getElementById(id);
const NAMES = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn' };
let tab = null;

const showQueue = (q) => {
  const box = $('queue');
  if (!q || !q.running) { box.hidden = true; return; }
  box.hidden = false;
  const job = q.jobs[q.idx] || {};
  $('queueText').textContent = q.paused
    ? `Scan paused on page ${q.idx + 1} of ${q.jobs.length}: its window is hidden.`
    : `Dashboard scan running: page ${q.idx + 1} of ${q.jobs.length}${job.platform ? ` (${NAMES[job.platform]})` : ''}, ${q.progress || 0} posts so far.`;
};

(async () => {
  const d = await chrome.storage.local.get(['sm_settings', 'sm_queue']);
  const s = d.sm_settings || {};
  if (s.days && [...$('days').options].some((o) => Number(o.value) === s.days)) $('days').value = String(s.days);
  showQueue(d.sm_queue);
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const m = ((tab && tab.url) || '').match(/^https:\/\/www\.(facebook|instagram|youtube|linkedin)\.com\//);
  if (m) { $('where').replaceChildren('Page detected: ', Object.assign(document.createElement('b'), { textContent: NAMES[m[1]] })); $('scan').disabled = false; }
  else $('where').textContent = 'Open a Facebook Page, Instagram profile, YouTube channel or LinkedIn company page to scan it.';
})();

$('dash').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));
$('focusScan').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'SM_QUEUE_FOCUS' }));

$('scan').addEventListener('click', async () => {
  const days = Number($('days').value) || 90;
  const s = (await chrome.storage.local.get('sm_settings')).sm_settings || {};
  await chrome.storage.local.set({ sm_settings: Object.assign(s, { days }) });
  $('scan').disabled = true;
  $('status').className = 'status';
  $('status').textContent = 'Starting…';
  try {
    let ready = false;
    try { const r = await chrome.tabs.sendMessage(tab.id, { type: 'SM_PING' }); ready = !!(r && r.ok); } catch (e) {}
    if (!ready) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FILES });
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'SM_START', days });
    if (!r || !r.ok) throw new Error((r && r.error) || 'The page did not respond. Reload it and try again.');
  } catch (e) {
    $('status').className = 'status err';
    $('status').textContent = String(e.message || e);
    $('scan').disabled = false;
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!tab || !sender.tab || sender.tab.id !== tab.id) return;
  if (msg.type === 'SM_PROGRESS') $('status').textContent = msg.paused ? 'Paused: bring the page back to the front.' : `${msg.count} posts found…`;
  if (msg.type === 'SM_DONE') {
    $('scan').disabled = false;
    $('status').className = msg.ok ? 'status' : 'status err';
    $('status').textContent = msg.ok
      ? `Saved ${msg.count} posts${msg.status && msg.status.complete ? '' : ' (partial scan)'}. The account is now in your dashboard.`
      : msg.error;
  }
});
chrome.storage.onChanged.addListener((c) => { if (c.sm_queue) showQueue(c.sm_queue.newValue); });
