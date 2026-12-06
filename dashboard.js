const $ = (id) => document.getElementById(id);
const { NAMES, REASONS: REASON_TEXT } = SMMetrics;
const ORDER = ['facebook', 'instagram', 'youtube', 'linkedin'];
// Validated as a set on the dark chart surface (adjacent-pair colour-blind separation and contrast).
const COLORS = { facebook: '#338ced', instagram: '#e24d8b', youtube: '#d28e05', linkedin: '#00a888' };
const SVGNS = 'http://www.w3.org/2000/svg';
const DAY = 864e5;

// ---------- state ----------
let S = { name: '', days: 90, tz: 'local', repeats: 'each', accounts: [] };  // settings (saved)
let store = {};        // scan records by account key
let queue = null;      // scan queue status
const view = { mode: null, hidden: new Set(), open: new Set() };  // chart and card state (not saved)
let chartData = null;

// ---------- helpers ----------
const h = (tag, attrs, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
};
const sv = (tag, attrs, text) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
};
const tzOpt = () => (S.tz && S.tz !== 'local' ? { timeZone: S.tz } : {});
const fmt = (n, d = 0) => (n == null ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, Object.assign({ day: 'numeric', month: 'short', year: 'numeric' }, tzOpt())) : '–');
const fmtDateTime = (ts) => (ts ? new Date(ts).toLocaleString(undefined, Object.assign({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, tzOpt())) : '–');
const fmtKey = (key, year) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, Object.assign({ day: 'numeric', month: 'short', timeZone: 'UTC' }, year ? { year: 'numeric' } : {})); };
const ago = (ts) => { if (!ts) return ''; const d = Math.floor((Date.now() - ts) / DAY); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
const mixText = (byType) => Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ') || '–';
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const slug = () => (S.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'social-cadence');
const stamp = () => new Date().toISOString().slice(0, 10);
const dot = (p) => h('span', { class: 'dot', style: `background:${COLORS[p]}`, 'aria-hidden': 'true' });
const tzLabel = () => (S.tz === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : S.tz);
const pct = (r) => (r == null ? '–' : r > 0 && r < 0.0001 ? '<0.01%' : `${fmt(r * 100, 2)}%`);
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many || one + 's'}`;
const saveSettings = () => chrome.storage.local.set({ sm_settings: S });
const version = () => { try { return chrome.runtime.getManifest().version; } catch (e) { return ''; } };

const byOrder = (a, b) => ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform) || a.handle.localeCompare(b.handle);
const scanned = () => S.accounts.map((a) => store[a.key]).filter(Boolean).sort(byOrder);
const opts = () => { const recs = scanned(); return { days: S.days, tz: S.tz, repeats: S.repeats, end: recs.length ? Math.max(...recs.map((r) => r.scannedAt)) : Date.now() }; };
const sortedAccounts = () => S.accounts.slice().sort(byOrder);

// ---------- account list ----------
function accountStatus(a) {
  if (!a) return { cls: '', label: '' };
  const rec = store[a.key];
  if (queue && queue.running) {
    const idxs = queue.jobs.map((j, i) => (j.key === a.key ? i : -1)).filter((i) => i >= 0);
    if (idxs.includes(queue.idx)) {
      const job = queue.jobs[queue.idx];
      const part = a.platform === 'youtube' ? ` (${/shorts/.test(job.url) ? 'Shorts' : /streams/.test(job.url) ? 'Live' : 'Videos'})` : '';
      return queue.paused
        ? { cls: 'warn', label: 'Paused', detail: 'The scan window is hidden. Bring it to the front to continue.', running: true }
        : { cls: 'run', label: 'Scanning' + part, detail: `${fmt(queue.progress || 0)} posts found so far`, running: true };
    }
    if (idxs.some((i) => i > queue.idx)) return { cls: 'wait', label: 'Waiting' };
  }
  const fails = queue ? (queue.results || []).filter((r) => r.key === a.key && !r.ok && !r.soft && (!rec || r.at > rec.scannedAt - 5000)) : [];
  if (!rec) return fails.length ? { cls: 'bad', label: 'Scan failed', detail: fails[0].error } : { cls: '', label: 'Not scanned yet' };
  const sts = rec.platform === 'youtube' ? Object.values(rec.sections || {}) : [rec.status];
  const complete = sts.length > 0 && sts.every((s) => s && s.complete);
  const detail = `${fmt(Object.keys(rec.posts || {}).length)} posts read, ${fmtDateTime(rec.scannedAt)}`;
  if (fails.length) return { cls: 'warn', label: 'Partly scanned', detail: fails[0].error };
  if ((rec.days || 0) < S.days) return { cls: 'warn', label: 'Scan again', detail: `Last scan covered ${rec.days} days; the window is ${S.days}` };
  return complete ? { cls: 'ok', label: 'Scanned', detail } : { cls: 'warn', label: 'Partial', detail: detail + '. See the notes below.' };
}

function renderList() {
  const busy = !!(queue && queue.running);
  const list = $('list');
  list.replaceChildren(...sortedAccounts().map((a) => {
    const st = accountStatus(a);
    return h('li', {},
      h('span', { class: 'plat' }, dot(a.platform), NAMES[a.platform]),
      h('a', { href: a.url, target: '_blank', rel: 'noopener', text: a.handle, title: a.url }),
      h('span', { class: 'st' }, h('span', { class: `pill ${st.cls}`, text: st.label }), st.detail ? h('span', { class: 'd', text: st.detail }) : null),
      h('span', { class: 'act' },
        h('button', { class: 'ghost mini', disabled: busy, text: store[a.key] ? 'Scan again' : 'Scan', 'aria-label': `Scan ${NAMES[a.platform]} ${a.handle}`, onclick: () => startScan([a]) }),
        h('button', { class: 'ghost mini danger', disabled: busy, text: 'Remove', 'aria-label': `Remove ${NAMES[a.platform]} ${a.handle}`, onclick: () => removeAccount(a) })),
      st.running && !queue.paused ? h('span', { class: 'prog', 'aria-hidden': 'true' }, h('i')) : null);
  }));
  const n = S.accounts.length;
  $('acc-count').textContent = n ? plural(n, 'account') : '';
  $('listEmpty').hidden = n > 0;
  $('scanAll').disabled = busy || !n;
  $('scanAll').textContent = n > 1 ? `Scan all ${n} accounts` : 'Scan all accounts';
  $('stop').hidden = !busy;
  $('focusScan').hidden = !busy;
  const q = queue, el = $('queue');
  el.className = 'status';
  if (!q) el.textContent = '';
  else if (q.running) el.textContent = `Page ${q.idx + 1} of ${q.jobs.length}. Keep the scan window open and in front.`;
  else if (q.aborted) el.textContent = `Scan stopped after ${q.results.length} of ${q.jobs.length} pages.`;
  else {
    const failed = (q.results || []).filter((r) => !r.ok && !r.soft);
    el.textContent = failed.length ? `Scan finished. ${plural(failed.length, 'page')} could not be read; see the list above.` : `Scan finished ${q.finishedAt ? fmtDateTime(q.finishedAt) : ''}.`;
    if (failed.length) el.className = 'status err';
  }
}

async function addLinks(text) {
  const parts = String(text || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return;
  let added = 0;
  const problems = [];
  for (const raw of parts) {
    const p = SMUrls.parse(raw);
    if (!p.ok) { problems.push(`${raw.length > 50 ? raw.slice(0, 50) + '…' : raw}: ${p.error}`); continue; }
    if (S.accounts.some((a) => a.key === p.key)) { problems.push(`${NAMES[p.platform]} ${p.handle} is already in the list.`); continue; }
    S.accounts.push({ key: p.key, platform: p.platform, handle: p.handle, url: p.url });
    added++;
  }
  if (added) { await saveSettings(); $('link').value = ''; }
  const msg = $('addMsg');
  msg.className = problems.length ? 'status err' : 'status';
  msg.textContent = [added ? `Added ${plural(added, 'account')}.` : '', ...problems].filter(Boolean).join(' ');
  render();
}

async function removeAccount(a) {
  if (store[a.key] && !confirm(`Remove ${NAMES[a.platform]} ${a.handle} and its scan results?`)) return;
  S.accounts = S.accounts.filter((x) => x.key !== a.key);
  delete store[a.key];
  await chrome.storage.local.set({ sm_settings: S, sm_accounts: store });
  render();
}

async function startScan(accounts) {
  const r = await chrome.runtime.sendMessage({ type: 'SM_QUEUE_START', accounts, days: S.days });
  if (!r || !r.ok) { $('queue').className = 'status err'; $('queue').textContent = (r && r.error) || 'Could not start the scan.'; }
}

// ---------- notes shown under each account ----------
function coverage(acc, m) {
  const notes = [];
  const one = (label, st) => {
    if (!st) return null;
    const lead = label ? `${label}: the scan` : 'The scan';
    if (st.reason === 'cutoff') return { cls: 'ok', text: `${lead} covered the full window (${plural(st.count, 'post')} read).` };
    if (st.reason === 'end-of-feed') return { cls: '', text: `${lead} reached the end of the feed after ${plural(st.count, 'post')}. If the account has more posts than that, the site stopped loading (check you are logged in) and the counts are a lower bound.` };
    if (st.reason === 'hidden') return { cls: 'warn', text: `${lead} paused because its window was hidden for 10 minutes. Counts are a lower bound; scan again and keep the window in front.` };
    return { cls: 'warn', text: `${lead} ${(REASON_TEXT[st.reason] || st.reason).toLowerCase()}. Counts are a lower bound.` };
  };
  if (acc.platform === 'youtube') {
    for (const [k, label] of [['video', 'Videos tab'], ['short', 'Shorts tab'], ['live', 'Live tab']]) {
      const n = one(label, (acc.sections || {})[k]);
      notes.push(n || { cls: '', text: `${label}: nothing read. The channel may not have this tab.` });
    }
  } else { const n = one('', acc.status); if (n) notes.push(n); }
  const dg = (acc.status && acc.status.diag) || {};
  if (m.scannedDays < m.days) notes.push({ cls: 'warn', text: `The last scan covered ${m.scannedDays} days but the window is now ${m.days}. Scan again to cover the whole window.` });
  if (m.staleDays >= 2) notes.push({ cls: 'warn', text: `This account was scanned ${m.staleDays} days before the most recent scan, so its latest days are missing. Scan it again.` });
  if (acc.platform === 'instagram') {
    if (dg.source === 'data') notes.push({ cls: 'ok', text: 'Read from the data Instagram loads for the profile: exact times, likes, comments and plays.' });
    else notes.push({ cls: 'warn', text: `Read from the profile grid${dg.data && dg.data.error ? ` (Instagram's data was unavailable: ${dg.data.error})` : ''}. Dates are exact; likes and comments are not shown in the grid, so engagement is blank.` });
  }
  if (dg.secondPassNew) notes.push({ cls: 'warn', text: `A second pass up the page found ${plural(dg.secondPassNew, 'post')} the first pass missed. They are included; the feed drops posts while scrolling, so scan again if the total matters.` });
  if (dg.secondPassNew === 0) notes.push({ cls: 'ok', text: 'A second pass up the page found nothing the first pass missed.' });
  if (dg.unreadable) notes.push({ cls: 'warn', text: `${plural(dg.unreadable, 'post')} never finished loading and could not be read. Counts are a lower bound.` });
  if (dg.stalled) notes.push({ cls: 'warn', text: 'Facebook showed "This is taking longer than expected" and stopped loading more posts. Reload the page and scan again for a fuller count.' });
  if (dg.loginWall) notes.push({ cls: 'warn', text: 'A login prompt was on the page. Log in to this site and scan again.' });
  if (dg.hiddenSeconds) notes.push({ cls: '', text: `The scan was paused for ${Math.round(dg.hiddenSeconds / 60) || 1} min while its window was hidden.` });
  if (!m.inWindow && m.lastPost) notes.push({ cls: 'warn', text: `No posts in this ${m.days}-day window. The most recent post is from ${fmtDate(m.lastPost)}.` });
  if (m.reposts.length) notes.push({ cls: '', text: `${plural(m.reposts.length, 'repost')} listed below but not counted as posts.` });
  if (m.repeats.length) notes.push({ cls: 'warn', text: `${plural(m.repeats.length, 'probable repeat')} (same day, same caption, same link). ${S.repeats === 'once' ? 'Counted once, as set above.' : 'Counted each time; switch "Repeated Facebook posts" to "Count once" if they are the same post.'}` });
  if (dg.pageFailures) notes.push({ cls: 'warn', text: `${plural(dg.pageFailures, 'video page')} could not be opened to read its date.` });
  if (dg.dateRoutes && dg.dateRoutes.sharpened) notes.push({ cls: 'ok', text: `${plural(dg.dateRoutes.sharpened, 'date')} shown as "5 d" or "2 w" made exact from Facebook's own tooltip.` });
  if (m.inferred) notes.push({ cls: '', text: `${plural(m.inferred, 'date')} not readable, placed between the posts either side.` });
  if (m.undated && acc.platform === 'facebook' && dg.shadowApi === false) notes.push({ cls: 'warn', text: 'This browser does not expose chrome.dom.openOrClosedShadowRoot, which is needed to read Facebook post dates. Use a current Chrome or Edge.' });
  if (m.undated) notes.push({ cls: 'warn', text: `${plural(m.undated, 'post')} could not be dated and ${m.undated === 1 ? 'is' : 'are'} left out of the counts.` });
  if (m.approx) notes.push({ cls: '', text: `${fmt(m.approx)} of the ${fmt(m.inWindow)} dates are approximate (from labels like "3 weeks ago").` });
  return notes;
}

// ---------- chart ----------
const niceStep = (max) => { for (const s of [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000]) if (max / s <= 5) return s; return Math.ceil(max / 5); };

// Stacked bars, one per day or week, one segment per platform; 2px surface gap between
// segments, 4px rounded data end, hairline grid. Colours are written into the SVG so the same
// element exports unchanged to PNG and into the HTML report.
function buildChart(d, signed) {
  const W = 1120, H = 400, L = 44, R = 12, T = 78, B = 44, SURF = '#0E1525';
  const pw = W - L - R, ph = H - T - B;
  const font = 'Segoe UI, system-ui, Arial, sans-serif';
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `Posts per ${d.unit} by platform, ${d.days} days` });
  svg.append(sv('rect', { x: 0, y: 0, width: W, height: H, fill: SURF }));
  const who = S.name.trim() ? `${S.name.trim()}: posts` : 'Posts';
  svg.append(sv('text', { x: L, y: 30, fill: '#E6F1FF', 'font-family': font, 'font-size': 17, 'font-weight': 600 },
    `${who} per ${d.unit} by platform, ${fmtKey(d.first, true).replace(/,/g, '')} to ${fmtKey(d.last, true).replace(/,/g, '')}`));
  let lx = L;
  for (const p of d.platforms) {
    const label = `${NAMES[p]} ${d.totals[p]}`;
    svg.append(sv('rect', { x: lx, y: 47, width: 11, height: 11, rx: 2, fill: COLORS[p] }));
    svg.append(sv('text', { x: lx + 17, y: 57, fill: '#E6F1FF', 'font-family': font, 'font-size': 13 }, label));
    lx += 17 + label.length * 7.3 + 20;
  }
  svg.append(sv('text', { x: lx, y: 57, fill: '#8A9BB8', 'font-family': font, 'font-size': 13 }, `Total ${d.grand} posts, ${(d.grand / d.days).toFixed(2)} per day`));
  const top = Math.max(1, d.max);
  const step = niceStep(top);
  const yMax = Math.ceil(top / step) * step;
  const yOf = (v) => T + ph - (v / yMax) * ph;
  for (let v = 0; v <= yMax; v += step) {
    svg.append(sv('line', { x1: L, x2: W - R, y1: yOf(v), y2: yOf(v), stroke: v === 0 ? '#3A4D75' : '#1C2740', 'stroke-width': 1 }));
    svg.append(sv('text', { x: L - 8, y: yOf(v) + 4, fill: '#8A9BB8', 'font-family': font, 'font-size': 12, 'text-anchor': 'end' }, String(v)));
  }
  const n = d.dates.length;
  const slot = pw / n;
  const bw = Math.min(24, Math.max(2, slot * 0.72));
  const every = Math.max(1, Math.ceil(n / 12));
  d.dates.forEach((date, i) => {
    const x = L + i * slot + (slot - bw) / 2;
    const name = d.unit === 'week' ? `Week from ${fmtKey(date, true)}` : fmtKey(date, true);
    const segs = d.platforms.filter((p) => d.series[p][i]);
    let acc = 0;
    segs.forEach((p, k) => {
      const v = d.series[p][i];
      const y0 = yOf(acc), y1 = yOf(acc + v);
      const gap = k > 0 ? 2 : 0; // surface gap between stacked segments
      const hgt = Math.max(1, y0 - y1 - gap);
      const yTop = y1, last = k === segs.length - 1;
      const r = last ? Math.min(4, bw / 2, hgt) : 0;
      const path = r
        ? `M${x},${(yTop + hgt).toFixed(2)} V${(yTop + r).toFixed(2)} Q${x},${yTop.toFixed(2)} ${(x + r).toFixed(2)},${yTop.toFixed(2)} H${(x + bw - r).toFixed(2)} Q${(x + bw).toFixed(2)},${yTop.toFixed(2)} ${(x + bw).toFixed(2)},${(yTop + r).toFixed(2)} V${(yTop + hgt).toFixed(2)} Z`
        : `M${x},${(yTop + hgt).toFixed(2)} V${yTop.toFixed(2)} H${(x + bw).toFixed(2)} V${(yTop + hgt).toFixed(2)} Z`;
      const el = sv('path', { d: path, fill: COLORS[p] });
      el.append(sv('title', {}, `${name}: ${v} ${NAMES[p]} post${v === 1 ? '' : 's'} (${d.perDayTotal[i]} in total)`));
      svg.append(el);
      acc += v;
    });
    // invisible hit area for the hover tooltip, wider than the bar
    svg.append(sv('rect', { x: (L + i * slot).toFixed(2), y: T, width: slot.toFixed(2), height: ph, fill: 'transparent', 'data-i': i, class: 'hit' }));
    if ((n - 1 - i) % every === 0) svg.append(sv('text', { x: (x + bw / 2).toFixed(2), y: H - B + 18, fill: '#8A9BB8', 'font-family': font, 'font-size': 12, 'text-anchor': 'middle' }, fmtKey(date)));
  });
  if (!d.grand) svg.append(sv('text', { x: L + pw / 2, y: T + ph / 2, fill: '#8A9BB8', 'font-family': font, 'font-size': 15, 'text-anchor': 'middle' }, d.platforms.length ? 'No dated posts in this window' : 'All platforms are hidden'));
  svg.append(sv('text', { x: W - R, y: H - 8, fill: '#5E6F8F', 'font-family': font, 'font-size': 11, 'text-anchor': 'end' }, `Days counted in ${tzLabel()} time`));
  if (signed) {
  const sig = sv('text', { x: L, y: H - 8, fill: '#8A9BB8', 'font-family': font, 'font-size': 11 });
  sig.append(sv('tspan', {}, 'Made with '), sv('tspan', { fill: '#f43f5e' }, '♥'), sv('tspan', {}, ' by '), sv('tspan', { fill: '#33E0FF', 'font-weight': 600 }, 'Gaurav'), sv('tspan', {}, ' · tools.gauraverse.com'));
  svg.append(sig);
  }
  return svg;
}

function currentChart() {
  const base = SMMetrics.daily(scanned(), opts());
  if (!base) return null;
  const mode = view.mode || (S.days > 120 ? 'week' : 'day');
  let d = SMMetrics.only(base, base.platforms.filter((p) => !view.hidden.has(p)));
  if (mode === 'week') d = SMMetrics.weekly(d);
  return { base, d, mode };
}

function showTip(evt) {
  const t = evt.target;
  if (!t.classList || !t.classList.contains('hit') || !chartData) { $('tip').hidden = true; return; }
  const d = chartData.d, i = Number(t.getAttribute('data-i'));
  const date = d.dates[i];
  const title = d.unit === 'week' ? `Week from ${fmtKey(date, true)}` : new Date(Date.UTC(...date.split('-').map((x, k) => Number(x) - (k === 1 ? 1 : 0)))).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const tip = $('tip');
  tip.replaceChildren(h('h5', { text: title }),
    ...(d.perDayTotal[i]
      ? [...d.platforms.filter((p) => d.series[p][i]).map((p) => h('div', {}, h('span', {}, dot(p), NAMES[p]), h('b', { text: String(d.series[p][i]) }))),
        h('div', { class: 'tot' }, h('span', { text: 'Total' }), h('b', { text: String(d.perDayTotal[i]) }))]
      : [h('div', {}, h('span', { text: 'No posts' }))]));
  tip.hidden = false;
  const wrap = $('chartWrap').getBoundingClientRect(), r = t.getBoundingClientRect();
  let left = r.left - wrap.left + r.width / 2 + 12;
  if (left + tip.offsetWidth > wrap.width) left = r.left - wrap.left - tip.offsetWidth - 8;
  tip.style.left = Math.max(0, left) + 'px';
  tip.style.top = Math.max(0, evt.clientY - wrap.top - tip.offsetHeight / 2) + 'px';
}

function renderChart() {
  chartData = currentChart();
  if (!chartData) return;
  const { base, d, mode } = chartData;
  $('modeDay').setAttribute('aria-pressed', String(mode === 'day'));
  $('modeWeek').setAttribute('aria-pressed', String(mode === 'week'));
  $('chips').replaceChildren(...base.platforms.map((p) => h('button', {
    'aria-pressed': String(!view.hidden.has(p)), title: view.hidden.has(p) ? `Show ${NAMES[p]}` : `Hide ${NAMES[p]}`,
    onclick: () => { if (view.hidden.has(p)) view.hidden.delete(p); else view.hidden.add(p); renderChart(); }
  }, dot(p), `${NAMES[p]} ${base.totals[p]}`)));
  $('chart').replaceChildren(buildChart(d));
  $('tip').hidden = true;
  // table view of exactly what the chart shows
  const t = SMMetrics.dailyTable(d);
  $('chartTable').replaceChildren(h('table', {},
    h('thead', {}, h('tr', {}, t.cols.map((c, i) => h('th', { class: i ? 'num' : null, text: i === 0 && d.unit === 'week' ? 'Week from' : c[0] })))),
    h('tbody', {}, t.rows.map((r) => h('tr', {}, t.cols.map((c, i) => h('td', { class: i ? 'num' : null, text: i ? String(r[c[1]]) : fmtKey(new Date(r.date).toISOString().slice(0, 10), true) })))),
      h('tr', { class: 'total' }, t.cols.map((c, i) => h('td', { class: i ? 'num' : null, text: i ? String(t.totals[c[1]]) : 'Total' }))))));
}

// ---------- summary tiles ----------
function renderTiles(recs, o) {
  const ms = recs.map((r) => [r, SMMetrics.compute(r, o)]);
  const posts = ms.reduce((n, [, m]) => n + m.inWindow, 0);
  const base = chartData ? chartData.base : SMMetrics.daily(recs, o);
  const activeDays = base ? base.perDayTotal.filter((x) => x > 0).length : 0;
  const busiest = ms.slice().sort((a, b) => b[1].inWindow - a[1].inWindow)[0];
  const engVals = ms.flatMap(([, m]) => m.posts.map(SMMetrics.engagement)).filter((x) => typeof x === 'number');
  const eng = engVals.length ? engVals.reduce((a, b) => a + b, 0) / engVals.length : null;
  const last = Math.max(0, ...ms.map(([, m]) => m.lastPost || 0));
  const attention = S.accounts.filter((a) => ['warn', 'bad', ''].includes(accountStatus(a).cls)).length;
  const tile = (v, label, small) => h('div', { class: 'tile' }, h('b', { text: v }), h('span', { text: label }), small ? h('small', { text: small }) : null);
  $('tiles').replaceChildren(
    tile(fmt(posts), 'posts in the window', `across ${plural(recs.length, 'account')}`),
    tile(fmt(posts / o.days, 2), 'posts per day', `${fmt((posts / o.days) * 7, 1)} per week`),
    tile(`${activeDays} of ${o.days}`, 'days with at least one post', base && o.days ? `${Math.round((activeDays / o.days) * 100)}% of days` : ''),
    tile(busiest && busiest[1].inWindow ? NAMES[busiest[0].platform] : '–', 'most active account', busiest && busiest[1].inWindow ? `${busiest[0].handle}: ${plural(busiest[1].inWindow, 'post')}` : 'no posts in the window'),
    tile(fmt(eng, 1), 'engagement per post', eng == null ? 'not shown by these platforms' : 'where the platform shows it'),
    tile(last ? new Date(last).toLocaleDateString(undefined, Object.assign({ day: 'numeric', month: 'short' }, tzOpt())) : '–', 'latest post', attention ? `${plural(attention, 'account')} need${attention === 1 ? 's' : ''} attention` : ago(last)));
  $('sum-sub').textContent = `${fmtKey(base.first, true)} to ${fmtKey(base.last, true)} · ${o.days} days · ${tzLabel()} time`;
}

function renderOverview(recs, o) {
  const head = ['Account', 'Scan', 'Followers', 'Posts', 'Per day', 'Per week', 'Days with a post', 'Main format', 'Engagement / post', 'Engagement rate', 'Last post'];
  const num = new Set([2, 3, 4, 5, 6, 8, 9]);
  const body = h('tbody');
  let total = 0, posts = 0;
  for (const acc of recs) {
    const m = SMMetrics.compute(acc, o);
    const st = accountStatus(S.accounts.find((a) => a.key === acc.key));
    total += m.perDay; posts += m.inWindow;
    body.append(h('tr', {},
      h('td', {}, h('a', { href: `#acc-${acc.key}`, onclick: () => { view.open.add(acc.key); const el = document.getElementById(`acc-${acc.key}`); if (el) el.open = true; } }, h('strong', {}, dot(acc.platform), ' ', NAMES[acc.platform])), h('div', { class: 'muted small', text: acc.handle })),
      h('td', {}, h('span', { class: `pill ${st.cls}`, text: st.label })),
      h('td', { class: 'num', text: fmt(acc.followers) }),
      h('td', { class: 'num', text: fmt(m.inWindow) }),
      h('td', { class: 'num big', text: fmt(m.perDay, 2) }),
      h('td', { class: 'num', text: fmt(m.perWeek, 1) }),
      h('td', { class: 'num', text: `${m.activeDays} of ${m.days}` }),
      h('td', { text: m.mainType ? `${m.mainType[0]} (${Math.round((m.mainType[1] / m.inWindow) * 100)}%)` : '–' }),
      h('td', { class: 'num', text: fmt(m.avgEngagement, 1) }),
      h('td', { class: 'num', text: pct(m.engagementRate) }),
      h('td', { class: m.inWindow ? null : 'quiet', text: fmtDate(m.lastPost) })));
  }
  if (recs.length > 1) body.append(h('tr', { class: 'total' }, h('td', { text: 'All accounts' }), h('td'), h('td'), h('td', { class: 'num', text: fmt(posts) }),
    h('td', { class: 'num big', text: fmt(total, 2) }), h('td', { class: 'num', text: fmt(total * 7, 1) }), h('td', { colspan: 5 })));
  $('overview').replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, head.map((t, i) => h('th', { class: num.has(i) ? 'num' : null, text: t })))), body));
}

const barList = (title, rows) => {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return h('div', {}, h('h4', { text: title }), h('div', { class: 'bars' }, rows.map(([k, v]) => [
    h('span', { text: k }), h('span', { class: 'bar' }, h('i', { style: `width:${(v / max) * 100}%` })), h('span', { class: 'muted', text: String(v) })])));
};
const postLink = (p) => (p.url ? h('a', { href: p.url, target: '_blank', rel: 'noopener', text: p.text || 'Open post' }) : (p.text || '(no caption)'));
const dateCell = (p) => h('td', { text: `${p.q === 'exact' ? '' : '~'}${fmtDateTime(p.ts)}`, title: p.q === 'exact' ? 'exact time' : p.q === 'inferred' ? 'inferred from the posts either side' : 'approximate' });

function postsTable(list, cols) {
  const tbody = h('tbody', {}, list.map((p) => h('tr', { 'data-s': `${p.type} ${p.text || ''}`.toLowerCase() }, cols.map((c) => c(p)))));
  return { tbody, table: h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.num ? 'num' : null, text: c.title })))), tbody) };
}
const col = (title, fn, num) => Object.assign((p) => h('td', { class: num ? 'num' : null }, fn(p)), { title, num });

function renderAccount(acc, o) {
  const m = SMMetrics.compute(acc, o);
  const st = accountStatus(S.accounts.find((a) => a.key === acc.key));
  const det = h('details', { class: 'acc', id: `acc-${acc.key}`, open: view.open.has(acc.key) });
  det.addEventListener('toggle', () => { if (det.open) view.open.add(acc.key); else view.open.delete(acc.key); });
  det.append(h('summary', {},
    h('div', { class: 'name' }, dot(acc.platform), `${NAMES[acc.platform]}: ${acc.handle}`, h('span', { class: `pill ${st.cls}`, text: st.label })),
    h('div', { class: 'quick' },
      h('span', {}, h('b', { text: fmt(m.inWindow) }), ' posts'), h('span', {}, h('b', { text: fmt(m.perDay, 2) }), ' per day'),
      h('span', {}, h('b', { text: `${m.activeDays}` }), ` of ${m.days} days`), h('span', {}, 'last post ', h('b', { text: fmtDate(m.lastPost) })))));
  const body = h('div', { class: 'body' });
  body.append(h('p', { class: 'sub' }, `${fmtKey(m.dates[0], true)} to ${fmtKey(m.dates[m.dates.length - 1], true)} (${m.days} days). Scanned ${fmtDateTime(acc.scannedAt)}. `, h('a', { href: acc.url, target: '_blank', rel: 'noopener', text: 'Open the account' })));
  const fact = (v, l) => h('div', {}, h('b', { text: v }), h('span', { text: l }));
  body.append(h('div', { class: 'facts' },
    fact(fmt(m.perDay, 2), 'posts per day'), fact(fmt(m.perWeek, 1), 'posts per week'), fact(fmt(m.inWindow), 'posts in window'),
    fact(`${m.activeDays}`, `days with a post, of ${m.days}`), fact(fmt(acc.followers), acc.platform === 'youtube' ? 'subscribers' : 'followers'),
    acc.platform === 'youtube' ? fact(fmt(m.avgViews), 'views per video') : fact(fmt(m.avgEngagement, 1), 'engagement per post')));
  const strip = h('div', { class: 'strip', role: 'img', 'aria-label': `Posts per day over ${m.days} days` });
  for (const d of m.strip) strip.append(h('i', { class: d.n >= 3 ? 'l3' : d.n === 2 ? 'l2' : d.n === 1 ? 'l1' : null, title: `${fmtKey(d.date, true)}: ${d.n} post${d.n === 1 ? '' : 's'}` }));
  body.append(strip, h('div', { class: 'strip-cap' }, h('span', { text: fmtKey(m.dates[0]) }), h('span', { text: 'one bar per day; brighter means more posts' }), h('span', { text: fmtKey(m.dates[m.dates.length - 1]) })));
  if (m.inWindow) body.append(h('div', { class: 'two' },
    barList('Formats', Object.entries(m.byType).sort((a, b) => b[1] - a[1])),
    barList('Posts by weekday', m.weekdays.map((w) => [w.name, w.n]))));
  body.append(h('div', { class: 'quality' }, h('h4', { text: 'How complete this is' }), coverage(acc, m).map((n) => h('p', { class: `note ${n.cls}`, text: n.text }))));

  if (m.top.length) {
    const t = postsTable(m.top, [col('Posted', (p) => `${p.q === 'exact' ? '' : '~'}${fmtDateTime(p.ts)}`), col('Format', (p) => p.type || ''), col('Post', postLink), col(m.topMetric === 'views' ? 'Views' : 'Engagement', (p) => fmt(p.score), true)]);
    body.append(h('details', {}, h('summary', { text: `Top ${m.top.length} posts by ${m.topMetric}` }), h('div', { class: 'scroll-x' }, t.table)));
  }
  if (m.posts.length) {
    const t = postsTable(m.posts, [col('Posted', (p) => `${p.q === 'exact' ? '' : '~'}${fmtDateTime(p.ts)}`), col('Format', (p) => p.type || ''), col('Post', (p) => [postLink(p), p.repeatOf ? h('span', { class: 'pill warn', text: 'probable repeat', style: 'margin-left:6px' }) : null]),
      col('Views', (p) => fmt(p.views), true), col('Reactions', (p) => fmt(p.reactions), true), col('Comments', (p) => fmt(p.comments), true), col('Shares', (p) => fmt(p.shares), true)]);
    const filter = h('input', { type: 'text', class: 'filter', placeholder: 'Filter by format or caption', 'aria-label': 'Filter posts' });
    filter.addEventListener('input', () => { const q = filter.value.trim().toLowerCase(); for (const tr of t.tbody.children) tr.hidden = q && !tr.getAttribute('data-s').includes(q); });
    body.append(h('details', {}, h('summary', { text: `All ${m.posts.length} posts in the window` }), filter, h('div', { class: 'scroll-x' }, t.table)));
  }
  if (m.reposts.length) {
    const t = postsTable(m.reposts, [col('Posted', (p) => fmtDateTime(p.ts)), col('Post', postLink)]);
    body.append(h('details', {}, h('summary', { text: `${plural(m.reposts.length, 'repost')} in the window (not counted)` }), h('div', { class: 'scroll-x' }, t.table)));
  }
  if (!m.posts.length && m.recent.length) {
    const t = postsTable(m.recent, [col('Posted', (p) => fmtDateTime(p.ts)), col('Format', (p) => p.type || ''), col('Post', postLink)]);
    body.append(h('details', { open: true }, h('summary', { text: `Most recent ${m.recent.length} posts read (all older than the window)` }), h('div', { class: 'scroll-x' }, t.table)));
  }
  if (acc.status && acc.status.diag) body.append(h('details', {}, h('summary', { text: 'Scan diagnostics (for troubleshooting)' }),
    h('pre', { text: JSON.stringify({ url: acc.url, version: acc.version, scannedDays: acc.days, reason: acc.status.reason, sections: acc.sections, diag: acc.status.diag }, null, 2) })));
  det.append(body);
  return det;
}

function render() {
  renderList();
  const recs = scanned();
  $('results').hidden = !recs.length;
  $('jump').hidden = !recs.length;
  if (!recs.length) { chartData = null; return; }
  const o = opts();
  renderChart();
  renderTiles(recs, o);
  renderOverview(recs, o);
  $('accounts').replaceChildren(...recs.map((r) => renderAccount(r, o)));
  $('ex-sub').textContent = `${plural(recs.length, 'account')}, last ${o.days} days, ${tzLabel()} time`;
}

// ---------- exports ----------
function downloadBlob(name, blob) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  const m = $('exMsg'); if (m) { m.className = 'status'; m.textContent = `Saved ${name} to your downloads.`; }
}
const downloadCsv = (name, text) => downloadBlob(name, new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
const svgText = (svg) => new XMLSerializer().serializeToString(svg);

function exportPng() {
  if (!chartData) return;
  const W = 1120, H = 400, scale = 2;
  const url = URL.createObjectURL(new Blob([svgText(buildChart(chartData.d, true))], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = W * scale; c.height = H * scale;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    c.toBlob((b) => downloadBlob(`${slug()}-chart_${stamp()}.png`, b), 'image/png');
  };
  img.onerror = () => { URL.revokeObjectURL(url); $('exMsg').className = 'status err'; $('exMsg').textContent = 'The chart could not be converted to PNG. Use the HTML report instead.'; };
  img.src = url;
}

function aboutRows(o, d) {
  const recs = scanned();
  return [
    ['Report', S.name.trim() || 'Social cadence report'],
    ['Window', `${d.first} to ${d.last} (${d.days} days)`],
    ['Days counted in', `${tzLabel()} time`],
    ['Repeated Facebook posts', S.repeats === 'once' ? 'Counted once' : 'Counted each time'],
    ['Accounts', recs.map((r) => `${NAMES[r.platform]}: ${r.handle}`).join(', ')],
    ['Posts in window', d.grand],
    ['Posts per day', Math.round((d.grand / d.days) * 100) / 100],
    ['Generated', new Date().toLocaleString()],
    ['Made with', `Social Cadence Mapper v${version()}, by Gaurav (tools.gauraverse.com)`],
    ['Posts per day', 'Posts in the window divided by the number of days in the window, including days with no posts.'],
    ['Engagement per post', 'Reactions or likes, plus comments, plus shares, averaged over posts where the platform shows them.'],
    ['Engagement rate', 'Engagement per post divided by followers.'],
    ['Reposts', 'Listed but not counted as posts (LinkedIn "reposted this").'],
    ['Probable repeats', 'Facebook posts on the same day with the same caption and link. Counted each time unless the setting says once.'],
    ['Date accuracy', '"approximate" comes from labels such as "3 weeks ago"; "inferred" sits between the posts either side.']
  ];
}

function exportXlsx() {
  if (!chartData) return;
  const o = opts();
  const recs = scanned();
  const d = chartData.base;
  const sum = SMMetrics.summaryTable(recs, o);
  sum.rows.forEach((r) => { r.lastPost = r.lastPost ? SMMetrics.wallClock(r.lastPost, o.tz) : null; r.scannedAt = SMMetrics.wallClock(r.scannedAt, o.tz); });
  const daily = SMMetrics.dailyTable(d);
  const posts = SMMetrics.postsTable(recs, o);
  posts.cols = posts.cols.map((c) => (c[1] === 'text' ? [c[0], c[1], c[2], 60] : c));
  const notes = { cols: [['Platform', 'platform', 'text'], ['Account', 'account', 'text'], ['Status', 'cls', 'text'], ['Note', 'text', 'text', 110]], rows: [] };
  for (const acc of recs) for (const n of coverage(acc, SMMetrics.compute(acc, o))) notes.rows.push({ platform: NAMES[acc.platform], account: acc.handle, cls: n.cls === 'ok' ? 'ok' : n.cls === 'warn' ? 'check' : 'info', text: n.text });
  const bytes = SMXlsx.build([
    Object.assign({ name: 'Summary' }, sum),
    Object.assign({ name: 'Posts per day' }, daily),
    Object.assign({ name: 'Posts' }, posts),
    Object.assign({ name: 'Notes' }, notes),
    { name: 'About', title: S.name.trim() ? `${S.name.trim()}: social cadence report` : 'Social cadence report', kv: aboutRows(o, d) }
  ], { title: S.name.trim() || 'Social cadence report', creator: SM_SIGNATURE.author, company: 'tools.gauraverse.com', signature: { text: SM_SIGNATURE.line, url: SM_SIGNATURE.site } });
  downloadBlob(`${slug()}-social-cadence_${stamp()}.xlsx`, new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}

function exportReport() {
  if (!chartData) return;
  const o = opts();
  const recs = scanned();
  const d = chartData.base;
  const rows = recs.map((acc) => {
    const m = SMMetrics.compute(acc, o);
    return `<tr><td><b>${esc(NAMES[acc.platform])}</b><br>${esc(acc.handle)}</td><td class="n">${esc(fmt(acc.followers))}</td><td class="n">${m.inWindow}</td><td class="n">${fmt(m.perDay, 2)}</td><td class="n">${fmt(m.perWeek, 1)}</td><td class="n">${m.activeDays} of ${m.days}</td><td>${esc(mixText(m.byType))}</td><td class="n">${fmt(m.avgEngagement, 1)}</td><td class="n">${pct(m.engagementRate)}</td><td class="n">${fmt(m.avgViews, 0)}</td><td>${esc(fmtDate(m.lastPost))}</td><td class="note">${esc(coverage(acc, m).map((n) => n.text).join(' '))}</td></tr>`;
  }).join('');
  const dayRows = d.dates.map((dt, i) => `<tr><td>${dt}</td>${d.platforms.map((p) => `<td class="n">${d.series[p][i] || ''}</td>`).join('')}<td class="n"><b>${d.perDayTotal[i] || ''}</b></td></tr>`).join('');
  const title = S.name.trim() ? `${S.name.trim()}: social cadence report` : 'Social cadence report';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="author" content="${esc(SM_SIGNATURE.author)}"><meta name="generator" content="Social Cadence Mapper ${esc(version())}"><style>
body{font:14px/1.5 Segoe UI,system-ui,Arial,sans-serif;color:#111827;max-width:1160px;margin:24px auto;padding:0 16px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}p.meta{color:#4B5563;margin:0 0 16px}
svg{max-width:100%;height:auto;border-radius:8px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{border-bottom:1px solid #E5E7EB;padding:6px 8px;text-align:left;vertical-align:top}th{font-size:12.5px;color:#4B5563}
td.n,th.n{text-align:right}td.note{font-size:12.5px;color:#4B5563;max-width:320px}
footer{margin-top:36px;border-top:1px solid #E5E7EB;font-size:12px;color:#111827}
footer .credit{text-align:center;padding:12px 0}footer .credit a{color:#0e9e7a;font-weight:600;text-decoration:none}footer .heart{color:#e11d48}
footer .bar{display:flex;justify-content:space-between;border-top:1px solid #E5E7EB;padding:9px 0 4px;font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:#6B7280}
footer .bar b{color:#111827}footer .bolt{color:#f59e0b}
@media print{h2{break-after:avoid}tr{break-inside:avoid}}
</style></head><body>
<h1>${esc(title)}</h1>
<p class="meta">${esc(fmtKey(d.first, true))} to ${esc(fmtKey(d.last, true))} (${d.days} days, counted in ${esc(tzLabel())} time). Generated ${esc(new Date().toLocaleString())}. ${d.grand} posts across all platforms, ${(d.grand / d.days).toFixed(2)} per day.</p>
${svgText(buildChart(chartData.d))}
<h2>By account</h2>
<table><thead><tr><th>Account</th><th class="n">Followers</th><th class="n">Posts</th><th class="n">Per day</th><th class="n">Per week</th><th class="n">Days with a post</th><th>Format mix</th><th class="n">Engagement / post</th><th class="n">Engagement rate</th><th class="n">Views / post</th><th>Last post</th><th>How complete</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Posts per day</h2>
<table><thead><tr><th>Date</th>${d.platforms.map((p) => `<th class="n">${esc(NAMES[p])}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${dayRows}
<tr><td><b>Total</b></td>${d.platforms.map((p) => `<td class="n"><b>${d.totals[p]}</b></td>`).join('')}<td class="n"><b>${d.grand}</b></td></tr></tbody></table>
<footer><div class="credit">Made with <span class="heart">♥</span> by <a href="${SM_SIGNATURE.site}">Gaurav</a> · <a href="${SM_SIGNATURE.site}">tools.gauraverse.com</a></div><div class="bar"><span><span class="bolt">⚡</span> <b>${d.grand}</b> posts mapped in this report</span><span>Social Cadence Mapper V${esc(version())} • Local &amp; private</span></div></footer>
</body></html>`;
  downloadBlob(`${slug()}-report_${stamp()}.html`, new Blob([html], { type: 'text/html' }));
}

// ---------- start-up and events ----------
function fillTimeZones() {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let zones = [];
  try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) { zones = ['UTC', 'Asia/Kolkata', 'Australia/Sydney', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore']; }
  $('tz').replaceChildren(h('option', { value: 'local', text: `This computer (${local})` }), ...zones.map((z) => h('option', { value: z, text: z.replace(/_/g, ' ') })));
}

async function load() {
  const d = await chrome.storage.local.get(['sm_settings', 'sm_accounts', 'sm_queue']);
  store = d.sm_accounts || {};
  queue = d.sm_queue || null;
  const s = d.sm_settings || {};
  S = { name: s.name || '', days: s.days || 90, tz: s.tz || 'local', repeats: s.repeats === 'once' ? 'once' : 'each', accounts: Array.isArray(s.accounts) ? s.accounts : null };
  if (!S.accounts) {
    // first run after 1.1: list whatever has already been scanned, nothing else
    S.accounts = Object.values(store).map((r) => { const p = SMUrls.parse(r.url); return { key: r.key, platform: r.platform, handle: r.handle, url: (p.ok && p.url) || r.url }; });
    await saveSettings();
  }
}

(async () => {
  fillTimeZones();
  await load();
  $('name').value = S.name;
  if (![...$('days').options].some((o) => Number(o.value) === S.days)) $('days').append(h('option', { value: S.days, text: `Last ${S.days} days` }));
  $('days').value = String(S.days);
  $('tz').value = S.tz;
  if ($('tz').value !== S.tz) { S.tz = 'local'; $('tz').value = 'local'; }
  $('repeats').value = S.repeats;
  render();
})();

$('add').addEventListener('click', () => addLinks($('link').value));
$('link').addEventListener('keydown', (e) => { if (e.key === 'Enter') addLinks($('link').value); });
$('link').addEventListener('paste', (e) => {
  const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
  if (/\s/.test(t.trim())) { e.preventDefault(); addLinks(t); }   // several links pasted at once
});
$('name').addEventListener('input', () => { S.name = $('name').value; saveSettings(); if (chartData) renderChart(); });
$('days').addEventListener('change', () => { S.days = Number($('days').value) || 90; view.mode = null; saveSettings(); render(); });
$('tz').addEventListener('change', () => { S.tz = $('tz').value; saveSettings(); render(); });
$('repeats').addEventListener('change', () => { S.repeats = $('repeats').value; saveSettings(); render(); });
$('scanAll').addEventListener('click', () => startScan(sortedAccounts()));
$('stop').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'SM_QUEUE_STOP' }));
$('focusScan').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'SM_QUEUE_FOCUS' }));
$('modeDay').addEventListener('click', () => { view.mode = 'day'; renderChart(); });
$('modeWeek').addEventListener('click', () => { view.mode = 'week'; renderChart(); });
$('expandAll').addEventListener('click', () => { for (const d of document.querySelectorAll('details.acc')) d.open = true; });
$('collapseAll').addEventListener('click', () => { for (const d of document.querySelectorAll('details.acc')) d.open = false; });
$('chart').addEventListener('mousemove', showTip);
$('chart').addEventListener('mouseleave', () => { $('tip').hidden = true; });
$('xlsxAll').addEventListener('click', exportXlsx);
$('pngChart').addEventListener('click', exportPng);
$('htmlReport').addEventListener('click', exportReport);
$('csvDaily').addEventListener('click', () => { if (chartData) downloadCsv(`${slug()}-posts-per-day_${stamp()}.csv`, SMMetrics.dailyCsv(chartData.base)); });
$('csvSummary').addEventListener('click', () => downloadCsv(`${slug()}-summary_${stamp()}.csv`, SMMetrics.summaryCsv(scanned(), opts())));
$('csvPosts').addEventListener('click', () => downloadCsv(`${slug()}-posts_${stamp()}.csv`, SMMetrics.postsCsv(scanned(), opts())));
$('clear').addEventListener('click', async () => {
  if (!confirm('Clear all scan results? Your account list and settings are kept.')) return;
  await chrome.storage.local.remove(['sm_accounts', 'sm_queue']);
});
chrome.storage.onChanged.addListener((c) => {
  if (c.sm_accounts) store = c.sm_accounts.newValue || {};
  if (c.sm_queue) queue = c.sm_queue.newValue || null;
  if (c.sm_settings && c.sm_settings.newValue && Array.isArray(c.sm_settings.newValue.accounts)) S.accounts = c.sm_settings.newValue.accounts; // a popup scan can add an account
  const qChanged = c.sm_queue && (!c.sm_queue.oldValue || !c.sm_queue.newValue || c.sm_queue.oldValue.running !== c.sm_queue.newValue.running || c.sm_queue.oldValue.idx !== c.sm_queue.newValue.idx);
  if (c.sm_accounts || c.sm_settings || qChanged) render();
  else if (c.sm_queue) renderList(); // progress ticks: refresh the list only
});
