// Turns stored scan records into cadence numbers and export tables. Pure functions, no DOM.
// Windows are whole calendar days in the chosen time zone, ending on the day of the latest scan.
(() => {
  const DAY = 864e5;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const PLATFORMS = ['facebook', 'instagram', 'youtube', 'linkedin'];
  const NAMES = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn' };
  const REASONS = {
    cutoff: 'Covered the full window', 'end-of-feed': 'Reached the end of the feed', stopped: 'Stopped by you',
    timeout: 'Hit the 15-minute limit', 'max-items': 'Hit the 2,000-post limit', hidden: 'Paused: scan tab was hidden'
  };

  const fmtCache = {};
  const parts = (ts, tz) => {
    if (!tz || tz === 'local') { const d = new Date(ts); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]; }
    const f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    const o = {};
    for (const p of f.formatToParts(ts)) o[p.type] = p.value;
    return [Number(o.year), Number(o.month), Number(o.day), Number(o.hour) % 24, Number(o.minute)];
  };
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (ts, tz) => { const [y, m, d] = parts(ts, tz); return `${y}-${pad(m)}-${pad(d)}`; };
  const localTime = (ts, tz) => { const [y, m, d, h, mi] = parts(ts, tz); return `${y}-${pad(m)}-${pad(d)} ${pad(h)}:${pad(mi)}`; };
  // Wall-clock time in the zone, as a UTC timestamp (for spreadsheet date cells, which have no zone).
  const wallClock = (ts, tz) => { const [y, m, d, h, mi] = parts(ts, tz); return Date.UTC(y, m - 1, d, h, mi); };
  const keyToUtc = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  // The last `days` calendar dates ending on the day of `end`.
  const windowDates = (end, days, tz) => {
    const base = keyToUtc(dayKey(end, tz));
    const out = [];
    for (let i = days - 1; i >= 0; i--) out.push(new Date(base - i * DAY).toISOString().slice(0, 10));
    return out;
  };
  const avg = (vals) => { const v = vals.filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const engagement = (p) => (p.reactions == null && p.comments == null && p.shares == null ? null : (p.reactions || 0) + (p.comments || 0) + (p.shares || 0));

  // Why a post is not counted ('' when it is). Reposts put someone's existing post back in the
  // feed; probable repeats are counted unless the user chose to count them once.
  const exclusion = (p, opts) => {
    if (p.type === 'repost') return 'repost';
    if (p.repeatOf && opts.repeats === 'once') return 'repeat';
    return '';
  };

  const compute = (acc, opts = {}) => {
    const days = opts.days || acc.days || 90;
    const tz = opts.tz || 'local';
    const end = opts.end || acc.scannedAt;
    const dates = windowDates(end, days, tz);
    const index = Object.fromEntries(dates.map((d, i) => [d, i]));
    const all = Object.values(acc.posts || {});
    const dated = all.filter((p) => p.ts);
    const inWinAll = dated.filter((p) => index[dayKey(p.ts, tz)] != null).sort((a, b) => b.ts - a.ts);
    const inWin = inWinAll.filter((p) => !exclusion(p, opts));
    const reposts = inWinAll.filter((p) => p.type === 'repost');
    const repeats = inWinAll.filter((p) => p.repeatOf && p.type !== 'repost');
    const byType = {};
    const counts = dates.map(() => 0);
    const wd = [0, 0, 0, 0, 0, 0, 0];
    for (const p of inWin) {
      byType[p.type || 'other'] = (byType[p.type || 'other'] || 0) + 1;
      const k = dayKey(p.ts, tz);
      counts[index[k]]++;
      wd[new Date(keyToUtc(k)).getUTCDay()]++;
    }
    const maxWd = Math.max(...wd);
    const avgEngagement = avg(inWin.map(engagement));
    const metric = acc.platform === 'youtube' ? (p) => p.views : engagement;
    const top = inWin.filter((p) => typeof metric(p) === 'number' && metric(p) > 0).sort((a, b) => metric(b) - metric(a)).slice(0, 5).map((p) => Object.assign({ score: metric(p) }, p));
    const mainType = Object.entries(byType).sort((a, b) => b[1] - a[1])[0] || null;
    return {
      days, tz, end, dates, start: keyToUtc(dates[0]), total: all.length, inWindow: inWin.length,
      undated: all.length - dated.length,
      approx: inWin.filter((p) => p.q !== 'exact' && p.q !== 'inferred').length,
      inferred: inWin.filter((p) => p.q === 'inferred').length,
      reposts, repeats,
      perDay: inWin.length / days, perWeek: (inWin.length / days) * 7,
      activeDays: counts.filter((n) => n > 0).length,
      byType, mainType, strip: dates.map((date, i) => ({ date, n: counts[i] })),
      weekdays: WEEKDAYS.map((name, i) => ({ name, n: wd[i] })),
      busiestWeekday: maxWd > 0 ? WEEKDAYS[wd.indexOf(maxWd)] : null,
      avgViews: avg(inWin.map((p) => p.views)), avgReactions: avg(inWin.map((p) => p.reactions)),
      avgComments: avg(inWin.map((p) => p.comments)), avgShares: avg(inWin.map((p) => p.shares)),
      avgEngagement, engagementRate: avgEngagement != null && acc.followers ? avgEngagement / acc.followers : null,
      lastPost: dated.length ? Math.max(...dated.map((p) => p.ts)) : null,
      // how many days of history the scan was asked to cover, and how old that scan is
      scannedDays: acc.days || 90, staleDays: Math.max(0, Math.round((end - acc.scannedAt) / DAY)),
      posts: inWin, top, topMetric: acc.platform === 'youtube' ? 'views' : 'engagement',
      recent: dated.slice().sort((a, b) => b.ts - a.ts).slice(0, 12)
    };
  };

  // Per-day post counts for every platform over one shared window.
  const daily = (accounts, opts = {}) => {
    if (!accounts.length) return null;
    const days = opts.days || Math.min(...accounts.map((a) => a.days || 90));
    const tz = opts.tz || 'local';
    const end = opts.end || Math.max(...accounts.map((a) => a.scannedAt));
    const dates = windowDates(end, days, tz);
    const index = Object.fromEntries(dates.map((d, i) => [d, i]));
    const present = PLATFORMS.filter((p) => accounts.some((a) => a.platform === p));
    const series = {}, totals = {};
    for (const p of present) { series[p] = dates.map(() => 0); totals[p] = 0; }
    for (const acc of accounts) {
      if (!series[acc.platform]) continue;
      for (const post of Object.values(acc.posts || {})) {
        if (!post.ts || exclusion(post, opts)) continue;
        const i = index[dayKey(post.ts, tz)];
        if (i == null) continue;
        series[acc.platform][i]++; totals[acc.platform]++;
      }
    }
    const perDayTotal = dates.map((_, i) => present.reduce((n, p) => n + series[p][i], 0));
    return { days, tz, end, start: keyToUtc(dates[0]), first: dates[0], last: dates[dates.length - 1], dates, platforms: present, series, totals, perDayTotal, max: Math.max(0, ...perDayTotal), grand: perDayTotal.reduce((a, b) => a + b, 0), unit: 'day' };
  };

  // Regroup a daily series into 7-day buckets counted back from the last day.
  const weekly = (d) => {
    const n = d.dates.length;
    const starts = [];
    for (let e = n; e > 0; e -= 7) starts.unshift(Math.max(0, e - 7));
    const bucket = (arr) => starts.map((s, i) => arr.slice(s, i + 1 < starts.length ? starts[i + 1] : n).reduce((a, b) => a + b, 0));
    const series = {};
    for (const p of d.platforms) series[p] = bucket(d.series[p]);
    const perDayTotal = bucket(d.perDayTotal);
    return Object.assign({}, d, { dates: starts.map((s) => d.dates[s]), series, perDayTotal, max: Math.max(0, ...perDayTotal), unit: 'week' });
  };

  // Hide platforms without touching the underlying data.
  const only = (d, keep) => {
    const platforms = d.platforms.filter((p) => keep.includes(p));
    const perDayTotal = d.dates.map((_, i) => platforms.reduce((n, p) => n + d.series[p][i], 0));
    return Object.assign({}, d, { platforms, perDayTotal, max: Math.max(0, ...perDayTotal), grand: perDayTotal.reduce((a, b) => a + b, 0) });
  };

  // ---------- export tables (shared by CSV and Excel) ----------
  // Each column: [header, key-or-fn, type]. Types: text, int, dec, pct, datetime, date, url.
  const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
  const scanResult = (acc) => {
    if (acc.platform === 'youtube' && acc.sections) return Object.entries(acc.sections).map(([k, s]) => `${k}: ${REASONS[s.reason] || s.reason}`).join('; ');
    return acc.status ? REASONS[acc.status.reason] || acc.status.reason : '';
  };

  const summaryTable = (accounts, opts = {}) => {
    const cols = [
      ['Platform', 'platform', 'text'], ['Account', 'account', 'text'], ['Followers', 'followers', 'int'],
      ['Posts in window', 'posts', 'int'], ['Posts per day', 'perDay', 'dec'], ['Posts per week', 'perWeek', 'dec'],
      ['Days with a post', 'activeDays', 'int'], ['Window days', 'days', 'int'], ['Main format', 'mainFormat', 'text'], ['Format mix', 'mix', 'text'],
      ['Busiest weekday', 'weekday', 'text'], ['Engagement per post', 'eng', 'dec'], ['Engagement rate', 'rate', 'pct'],
      ['Views per post', 'views', 'dec'], ['Reactions per post', 'reactions', 'dec'], ['Comments per post', 'comments', 'dec'], ['Shares per post', 'shares', 'dec'],
      ['Reposts (not counted)', 'reposts', 'int'], ['Probable repeats', 'repeats', 'int'], ['Undated posts', 'undated', 'int'], ['Approximate dates', 'approx', 'int'],
      ['Last post', 'lastPost', 'datetime'], ['Scanned at', 'scannedAt', 'datetime'], ['Scan covered days', 'scannedDays', 'int'], ['Scan result', 'result', 'text'], ['Account link', 'url', 'url']
    ];
    const rows = accounts.map((acc) => {
      const m = compute(acc, opts);
      return {
        platform: NAMES[acc.platform] || acc.platform, account: acc.handle, followers: acc.followers ?? null, posts: m.inWindow,
        perDay: r2(m.perDay), perWeek: r2(m.perWeek), activeDays: m.activeDays, days: m.days,
        mainFormat: m.mainType ? m.mainType[0] : '', mix: Object.entries(m.byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', '),
        weekday: m.busiestWeekday || '', eng: r2(m.avgEngagement), rate: m.engagementRate == null ? null : m.engagementRate,
        views: r2(m.avgViews), reactions: r2(m.avgReactions), comments: r2(m.avgComments), shares: r2(m.avgShares),
        reposts: m.reposts.length, repeats: m.repeats.length, undated: m.undated, approx: m.approx,
        lastPost: m.lastPost, scannedAt: acc.scannedAt, scannedDays: m.scannedDays, result: scanResult(acc), url: acc.url || ''
      };
    });
    return { cols, rows };
  };

  const dailyTable = (d) => {
    const cols = [['Date', 'date', 'date'], ...d.platforms.map((p) => [NAMES[p], p, 'int']), ['Total', 'total', 'int']];
    const rows = d.dates.map((dt, i) => Object.assign({ date: keyToUtc(dt), total: d.perDayTotal[i] }, Object.fromEntries(d.platforms.map((p) => [p, d.series[p][i]]))));
    const totals = Object.assign({ date: 'Total', total: d.grand }, Object.fromEntries(d.platforms.map((p) => [p, d.totals[p]])));
    return { cols, rows, totals };
  };

  const postsTable = (accounts, opts = {}) => {
    const cols = [
      ['Platform', 'platform', 'text'], ['Account', 'account', 'text'], ['Posted (local time)', 'local', 'datetime'], ['Day', 'day', 'text'], ['Weekday', 'weekday', 'text'],
      ['Format', 'type', 'text'], ['Counted', 'counted', 'text'], ['Not counted because', 'why', 'text'], ['Date accuracy', 'q', 'text'],
      ['Views', 'views', 'int'], ['Reactions / likes', 'reactions', 'int'], ['Comments', 'comments', 'int'], ['Shares', 'shares', 'int'], ['Engagement', 'eng', 'int'],
      ['Caption', 'text', 'text'], ['Link', 'url', 'url'], ['Repeat of', 'repeatOf', 'text'], ['Post id', 'id', 'text'], ['Posted (UTC, ISO)', 'iso', 'text'],
      ['Window', 'window', 'text'], ['Scan covered the window', 'covers', 'text'], ['Scanned at (UTC, ISO)', 'scanned', 'text']
    ];
    const QUALITY = { exact: 'exact', approx: 'approximate', inferred: 'inferred from neighbours', unknown: 'no date' };
    const rows = [];
    for (const acc of accounts) {
      const m = compute(acc, opts);
      const inSet = new Set(m.dates);
      for (const p of Object.values(acc.posts || {}).sort((a, b) => (b.ts || 0) - (a.ts || 0))) {
        const k = p.ts ? dayKey(p.ts, m.tz) : '';
        const inW = !!p.ts && inSet.has(k);
        const why = !p.ts ? 'no date' : !inW ? 'outside window' : exclusion(p, opts);
        rows.push({
          platform: NAMES[acc.platform] || acc.platform, account: acc.handle, local: p.ts ? wallClock(p.ts, m.tz) : null, day: k,
          weekday: k ? WEEKDAYS[new Date(keyToUtc(k)).getUTCDay()] : '', type: p.type || '', counted: why ? 'no' : 'yes', why,
          q: QUALITY[p.q] || p.q || '', views: p.views ?? null, reactions: p.reactions ?? null, comments: p.comments ?? null, shares: p.shares ?? null,
          eng: engagement(p), text: p.text || '', url: p.url || '', repeatOf: p.repeatOf || '', id: p.id, iso: p.ts ? new Date(p.ts).toISOString() : '',
          window: `${m.dates[0]} to ${m.dates[m.dates.length - 1]}`, covers: m.scannedDays >= m.days ? 'yes' : 'no', scanned: new Date(acc.scannedAt).toISOString()
        });
      }
    }
    return { cols, rows };
  };

  // ---------- CSV ----------
  // Text that starts with = + - @ or a tab/CR is treated as a formula by Excel and LibreOffice;
  // prefixing a single quote keeps it as text (OWASP CSV-injection guidance).
  const guard = (s) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);
  const csvCell = (v) => {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    const s = guard(String(v));
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const cellText = (v, type, tz) => {
    if (v == null || v === '') return null;
    if (type === 'datetime') return typeof v === 'number' ? new Date(v).toISOString().slice(0, 16).replace('T', ' ') : v;
    if (type === 'date') return typeof v === 'number' ? new Date(v).toISOString().slice(0, 10) : v;
    if (type === 'pct') return Math.round(v * 1e6) / 1e4; // percent with 4 decimals, so small rates are not shown as 0
    return v;
  };
  const tableCsv = (t, tz) => {
    const out = [t.cols.map((c) => c[0] + (c[2] === 'pct' ? ' (%)' : ''))];
    for (const r of t.rows) out.push(t.cols.map((c) => cellText(r[c[1]], c[2], tz)));
    if (t.totals) out.push(t.cols.map((c) => cellText(t.totals[c[1]], c[2] === 'date' ? 'text' : c[2], tz)));
    return toCsv(out);
  };
  // Summary dates are real instants: show them in the chosen zone.
  const summaryCsv = (accounts, opts = {}) => {
    const t = summaryTable(accounts, opts);
    t.rows.forEach((r) => { r.lastPost = r.lastPost ? wallClock(r.lastPost, opts.tz) : null; r.scannedAt = wallClock(r.scannedAt, opts.tz); });
    return tableCsv(t, opts.tz);
  };
  const postsCsv = (accounts, opts = {}) => tableCsv(postsTable(accounts, opts), opts.tz);
  const dailyCsv = (d) => tableCsv(dailyTable(d), d.tz);

  globalThis.SMMetrics = { compute, daily, weekly, only, dailyCsv, postsCsv, summaryCsv, toCsv, csvCell, dayKey, localTime, wallClock, windowDates, summaryTable, dailyTable, postsTable, PLATFORMS, NAMES, REASONS, engagement, exclusion };
})();
