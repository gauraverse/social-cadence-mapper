// Headless checks: parsers, id-to-date decoders, metrics, URL expansion, and a smoke run of
// each collector against a SYNTHETIC page. The synthetic pages mirror the markup the
// collectors expect; they do not prove the live sites still use that markup.
const fs = require('fs');
const path = require('path');
const os = require('os');
// jsdom is installed OUTSIDE the extension folder (Chrome will not load a folder that contains
// node_modules). Point SCM_DEPS at that node_modules folder; see RELEASING.md.
const req = (() => { try { require.resolve('jsdom'); return require; } catch (e) { return require('module').createRequire(path.join(process.env.SCM_DEPS || path.join(__dirname, '..', '..', 'scm-test-deps', 'node_modules'), 'x.js')); } })();
const { JSDOM } = req('jsdom');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } };
const DAY = 864e5;

function makeWindow(url, html) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.scrollBy = () => {};
  const store = {};
  w.chrome = {
    storage: { local: { get: async (k) => (Array.isArray(k) ? Object.fromEntries(k.map((x) => [x, store[x]])) : { [k]: store[k] }), set: async (o) => Object.assign(store, o) } },
    runtime: { sendMessage: () => Promise.resolve({ autostart: false }), onMessage: { addListener() {} } },
    // Stand-in for chrome.dom.openOrClosedShadowRoot: a saved page writes each shadow root as
    // <template shadowrootmode="closed"> inside its host, so the template content is the root.
    dom: { openOrClosedShadowRoot: (el) => { const t = Array.from(el.children).find((c) => c.tagName === 'TEMPLATE' && c.hasAttribute('shadowrootmode')); return t ? t.content : null; } }
  };
  w.console.info = () => {};
  w.fetch = async () => ({ ok: false });
  for (const f of ['lib/urls.js', 'content/common.js', 'content/youtube.js', 'content/instagram.js', 'content/linkedin.js', 'content/facebook.js', 'content/main.js']) w.eval(read(f));
  w.__SM.delayOverride = 2;
  w.__SM.minPostsOverride = 0; // most tests check the stop-at-window rule on tiny pages
  return { w, store };
}

(async () => {
  // ---------- parsers ----------
  const { w } = makeWindow('https://www.youtube.com/', '<p></p>');
  const SM = w.__SM;
  const now = Date.UTC(2026, 9, 3, 6, 0, 0);
  ok('count K', SM.parseCount('35K') === 35000);
  ok('count 1.2K', SM.parseCount('1.2K') === 1200);
  ok('count comma', SM.parseCount('3,456') === 3456);
  ok('count M', SM.parseCount('1.5M subscribers') === 1500000);
  ok('count plain', SM.parseCount('615') === 615);
  ok('count none', SM.parseCount('abc') === null);
  ok('ago weeks', Math.round((now - SM.parseAgo('1.2K views • 3 weeks ago', now).ts) / DAY) === 21);
  ok('when 3d', Math.round((now - SM.parseWhen('3d', now).ts) / DAY) === 3);
  ok('when 2mo', Math.round((now - SM.parseWhen('2mo •', now).ts) / DAY) === 61);
  ok('when 5m is minutes', now - SM.parseWhen('5m', now).ts === 300000);
  ok('when abs US', new Date(SM.parseWhen('September 12 at 4:00 PM', now).ts).getMonth() === 8);
  ok('when abs AU', new Date(SM.parseWhen('12 September at 16:00', now).ts).getDate() === 12);
  ok('when abs year', new Date(SM.parseWhen('12 September 2025', now).ts).getFullYear() === 2025);
  ok('when rolls back a year', new Date(SM.parseWhen('December 20', now).ts).getFullYear() === 2025);
  ok('when rejects names', SM.parseWhen('Maya 12', now) === null && SM.parseWhen('Example Org', now) === null && SM.parseWhen('May Day picnic 12', now) === null);
  ok('when hours ago is exact', SM.parseWhen('3 hours ago', now).q === 'exact' && now - SM.parseWhen('3 hours ago', now).ts === 3 * 36e5);
  ok('when fb formats', new Date(SM.parseWhen('10 June', now).ts).getMonth() === 5 && new Date(SM.parseWhen('6 June 2025', now).ts).getFullYear() === 2025 && !!SM.parseWhen('Saturday 3 October 2026 at 10:15', now));
  ok('when rejects video timer and counters', SM.parseWhen('0:00', now) === null && SM.parseWhen('2:27', now) === null && SM.parseWhen('1', now) === null && SM.parseWhen('Learn More', now) === null);
  ok('when rejects long', SM.parseWhen('x'.repeat(60), now) === null);

  // ---------- id decoders ----------
  // Instagram: "C..." shortcodes began mid-2020 and "D..." in the second half of 2024.
  const c0 = new Date(SM.igShortcodeToTs('CAAAAAAAAAA', now)), d0 = new Date(SM.igShortcodeToTs('DAAAAAAAAAA', now));
  ok('ig C prefix ~2020', c0.getUTCFullYear() === 2020, c0.toISOString());
  ok('ig D prefix ~2024', d0.getUTCFullYear() === 2024, d0.toISOString());
  ok('ig round trip', (() => { // encode a known time, decode it back
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const t = Date.UTC(2026, 7, 15, 3, 4, 5); let id = (BigInt(t) - 1314220021721n) << 23n; let s = '';
    while (id > 0n) { s = A[Number(id % 64n)] + s; id /= 64n; }
    return SM.igShortcodeToTs(s, now) === t;
  })());
  // LinkedIn: second route = "first 41 bits of the binary id".
  const li = '7000000000000000000';
  const viaBits = parseInt(BigInt(li).toString(2).slice(0, 41), 2);
  ok('li two routes agree', SM.liIdToTs(li, now) === viaBits, [SM.liIdToTs(li, now), viaBits]);
  ok('li 70.. is late 2022', new Date(SM.liIdToTs(li, now)).toISOString().startsWith('2022-11'), new Date(SM.liIdToTs(li, now)).toISOString());
  ok('li rejects junk', SM.liIdToTs('abc', now) === null);

  // ---------- links ----------
  w.eval(read('lib/metrics.js'));
  const U = w.SMUrls, M = w.SMMetrics;
  {
    const yt = U.parse('https://www.youtube.com/@examplechannel/videos');
    ok('link yt', yt.ok && yt.key === 'youtube:@examplechannel' && yt.jobs.join() === 'https://www.youtube.com/@examplechannel/videos,https://www.youtube.com/@examplechannel/shorts,https://www.youtube.com/@examplechannel/streams', yt);
    const li = U.parse('https://www.linkedin.com/company/example-org/?viewAsMember=true');
    ok('link li', li.key === 'linkedin:example-org' && li.jobs[0] === 'https://www.linkedin.com/company/example-org/posts/?feedView=all&viewAsMember=true', li);
    ok('link ig, no scheme, mixed case', U.parse('instagram.com/SomeBrand?hl=en').key === 'instagram:somebrand' && U.parse('instagram.com/SomeBrand').url === 'https://www.instagram.com/SomeBrand/');
    ok('link fb forms', U.parse('https://m.facebook.com/examplepage').key === 'facebook:examplepage' && U.parse('https://www.facebook.com/profile.php?id=1000123').key === 'facebook:1000123' && U.parse('https://www.facebook.com/people/Some-Org/61550001234/').key === 'facebook:61550001234');
    ok('link same account from different pages has one key', U.parse('https://www.youtube.com/@x/shorts').key === U.parse('youtube.com/@x').key);
    ok('link rejects posts and other sites with a reason', !U.parse('https://www.instagram.com/p/DUZVOg6EtrZ/').ok && !U.parse('https://www.facebook.com/watch/?v=1').ok && !U.parse('https://www.youtube.com/watch?v=abc').ok && /supported/.test(U.parse('https://x.com/someone').error) && !U.parse('   ').ok);
  }

  // ---------- metrics ----------
  const acc = { platform: 'x', handle: 'h', scannedAt: now, days: 90, posts: {} };
  for (let i = 0; i < 45; i++) acc.posts['a' + i] = { id: 'a' + i, ts: now - i * 2 * DAY - 3600e3, q: 'exact', type: i % 3 ? 'image' : 'reel', reactions: 10 };
  acc.posts.old = { id: 'old', ts: now - 120 * DAY, q: 'exact', type: 'image' };
  acc.posts.nodate = { id: 'nodate', ts: null, q: 'unknown', type: 'image' };
  const m = M.compute(acc);
  ok('metrics window count', m.inWindow === 45, m.inWindow);
  ok('metrics per day', m.perDay === 0.5);
  ok('metrics per week', m.perWeek === 3.5);
  ok('metrics mix', m.byType.reel === 15 && m.byType.image === 30, m.byType);
  ok('metrics undated', m.undated === 1);
  ok('metrics strip', m.strip.length === 90 && m.strip.reduce((a, b) => a + b.n, 0) === 45);
  ok('metrics active days', m.activeDays === 45);
  ok('metrics avg', m.avgReactions === 10 && m.avgViews === null);
  ok('metrics mutation', (() => { delete acc.posts.a0; return M.compute(acc).inWindow === 44; })());
  ok('csv quoting', M.toCsv([['a,b', 'c"d']]) === '"a,b","c""d"');

  // ---------- collectors on synthetic pages ----------
  const recentLi = (daysAgo) => (BigInt(Date.now() - daysAgo * DAY) << 22n).toString();
  {
    const mk = (d, body, extra = '') => `<div data-urn="urn:li:activity:${recentLi(d)}"><div class="update-components-text">${body}</div>${extra}<span class="social-details-social-counts__reactions-count">12</span><span>3 comments</span><span>1 repost</span></div>`;
    const html = `<main><div class="org-top-card">Example Org 1,234 followers</div>${mk(2, 'Diwali hub')}${mk(10, 'Health forum', '<video></video>')}${mk(40, 'Volunteers', '<div class="update-components-image"></div>')}${mk(100, 'old1')}${mk(110, 'old2')}${mk(120, 'old3')}${mk(130, 'old4')}</main>`;
    const t = makeWindow('https://www.linkedin.com/company/example-org/posts/?feedView=all', html);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['linkedin:example-org'];
    const mm = M.compute(rec);
    ok('li smoke ok', out.ok && rec.status.reason === 'cutoff', out);
    ok('li smoke window', mm.inWindow === 3, mm.inWindow);
    ok('li smoke types', mm.byType.video === 1 && mm.byType.image === 1 && mm.byType.text === 1, mm.byType);
    ok('li smoke engagement', mm.avgReactions === 12 && mm.avgComments === 3, [mm.avgReactions, mm.avgComments]);
    ok('li smoke followers', rec.followers === 1234, rec.followers);
  }
  {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const code = (d) => { let id = (BigInt(Date.now() - d * DAY) - 1314220021721n) << 23n; let s = ''; while (id > 0n) { s = A[Number(id % 64n)] + s; id /= 64n; } return s; };
    const html = `<head><meta property="og:description" content="812 Followers, 40 Following, 230 Posts - Example Org"></head><main><header></header>
      <a href="/exampleorg/p/${code(1)}/"><img alt="Seniors hub"><svg aria-label="Carousel"></svg></a>
      <a href="/exampleorg/reel/${code(5)}/"><img alt="Reel"></a>
      <a href="/p/${code(30)}/"><img alt="Photo"></a>
      <a href="/someoneelse/p/${code(2)}/"><img></a>
      <a href="/p/${code(200)}/"><img></a></main>`;
    const t = makeWindow('https://www.instagram.com/exampleorg/', html);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['instagram:exampleorg'];
    const mm = M.compute(rec);
    ok('ig smoke ok', out.ok && rec.status.reason === 'end-of-feed', out);
    ok('ig smoke window', mm.inWindow === 3 && mm.total === 4, [mm.inWindow, mm.total]);
    ok('ig smoke types', mm.byType.carousel === 1 && mm.byType.reel === 1 && mm.byType.image === 1, mm.byType);
    ok('ig smoke followers', rec.followers === 812 && rec.totalPosts === 230, [rec.followers, rec.totalPosts]);
  }
  {
    const item = (id, meta, short) => `<ytd-rich-item-renderer><a href="${short ? '/shorts/' + id : '/watch?v=' + id}"></a><h3 id="video-title" title="Title ${id}">Title ${id}</h3><span>${meta}</span></ytd-rich-item-renderer>`;
    const html = `<head><link rel="canonical" href="https://www.youtube.com/channel/UC0000000000000000000000"></head><div id="page-header">Example Channel 1.2K subscribers 310 videos</div>
      ${item('aaaaaaaaaa1', '120 views 2 days ago')}${item('aaaaaaaaaa2', '1.5K views 3 weeks ago')}${item('aaaaaaaaaa3', '90 views 5 months ago')}
      <div hidden>${item('hiddenhidd1', '5 views 1 day ago')}</div>`;
    const t = makeWindow('https://www.youtube.com/@examplechannel/videos', html);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['youtube:@examplechannel'];
    const mm = M.compute(rec);
    ok('yt smoke ok', out.ok, out);
    ok('yt smoke window', mm.inWindow === 2 && mm.total === 3, [mm.inWindow, mm.total]);
    ok('yt smoke views', mm.avgViews === 810, mm.avgViews);
    ok('yt smoke subs', rec.followers === 1200 && rec.totalPosts === 310, [rec.followers, rec.totalPosts]);
    ok('yt smoke approx flagged', mm.approx === 2);
    ok('yt smoke section', rec.sections.video && !rec.sections.short);
  }
  {
    const t = makeWindow('https://www.youtube.com/@examplechannel', '<p></p>');
    const out = await t.w.__SM.run(90);
    ok('yt wrong tab gives a clear error', !out.ok && /Videos, Shorts or Live/.test(out.error), out);
  }
  // ---------- Facebook: synthetic page in the real layout ----------
  {
    const btn = (r, n) => `<div role="button" aria-label="${r}"><div data-ad-rendering-role="${r}_button"></div>${n ? `<span>${n}</span>` : ''}</div>`;
    const post = (pos, when, body, o = {}) => `<div aria-posinset="${pos}"><div data-virtualized="false">
      <div data-ad-rendering-role="profile_name"><h2><a href="https://www.facebook.com/examplepage?__cft__[0]=x">Example Org</a>${o.live ? ' was live.' : ''}</h2></div>
      <a role="link" href="?__cft__[0]=x"><span><span aria-labelledby="_r_${pos}_"><span><template shadowrootmode="closed">${when}</template></span></span></span></a><span>·</span><span>Shared with Public</span>
      ${body ? `<div data-ad-rendering-role="story_message">${body}</div>` : ''}${o.extra || ''}
      ${(o.react || []).map((r) => `<div aria-label="${r}" role="button"></div>`).join('')}
      ${btn('like', o.likes)}${btn('comment', o.comments)}${btn('share', o.shares)}</div></div>`;
    const html = `<div role="main"><div>Example Org 35K followers • 176 following</div>
      <div><h2>Featured</h2><a href="https://www.facebook.com/examplepage/posts/pfbidFEATURED"><span><template shadowrootmode="closed">10 June</template></span><div data-ad-preview="message">Featured, must not be counted</div></a></div>
      ${post(1, '3 hours ago', '', { live: true, extra: '<video></video><a aria-label="Enlarge" href="https://www.facebook.com/examplepage/videos/2368915910308612/?__cft__[0]=x"></a>' })}
      ${post(2, 'Yesterday at 14:05', 'Hub photos 9 February', { extra: '<a href="https://www.facebook.com/photo/?fbid=1&set=a"><img></a><a href="https://www.facebook.com/photo/?fbid=2&set=a"><img></a>', likes: 15, comments: 4, shares: 1, react: ['Like: 12 people', 'Love: 3 people'] })}
      ${post(3, '5 d', 'Forum notice', { likes: 2 })}
      ${post(4, '12 September at 16:00', 'Link post', { extra: '<div data-ad-rendering-role="meta">youtube.com</div>' })}
      ${post(5, 'scrambled-no-date', 'Undated one')}
      <div aria-posinset="6"><div data-virtualized="true"></div></div>
      </div>`;
    const t = makeWindow('https://www.facebook.com/examplepage', html);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['facebook:examplepage'];
    const mm = M.compute(rec);
    const P = rec.posts;
    ok('fb ok', out.ok, out);
    ok('fb featured excluded, virtualised not counted', mm.total === 5, mm.total);
    ok('fb window and undated', mm.inWindow === 4 && mm.undated === 1, [mm.inWindow, mm.undated]);
    ok('fb types', P.pos1.type === 'live video' && P.pos2.type === 'photo album' && P.pos3.type === 'text' && P.pos4.type === 'link', [P.pos1.type, P.pos2.type, P.pos3.type, P.pos4.type]);
    ok('fb reactions summed from labels', P.pos2.reactions === 15 && P.pos2.comments === 4 && P.pos2.shares === 1, P.pos2);
    ok('fb like-button count', P.pos3.reactions === 2 && P.pos3.comments === 0, P.pos3);
    ok('fb video url', /\/videos\/2368915910308612\/$/.test(P.pos1.url), P.pos1.url);
    ok('fb body date not mistaken for timestamp', Math.round((Date.now() - P.pos2.ts) / DAY) === 1, P.pos2.ts);
    ok('fb followers', rec.followers === 35000, rec.followers);
    ok('fb unreadable flagged', rec.status.diag.unreadable === 1 && rec.status.complete === false, rec.status);
    ok('fb undated sample kept', rec.status.diag.undatedSamples.length === 1);
  }

  // ---------- real page dumps (scrubbed) ----------
  const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
  {
    const t = makeWindow('https://www.facebook.com/examplepage', `<div role="main">${fx('facebook_feed.html')}</div>`);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['facebook:examplepage'];
    const P = rec.posts;
    ok('fb real: three rendered posts read', out.ok && Object.keys(P).length === 3, Object.keys(P));
    ok('fb real: all dated today', Object.values(P).every((p) => p.ts && Date.now() - p.ts < DAY && p.q === 'exact'), Object.values(P).map((p) => [p.ts, p.q]));
    ok('fb real: types', P.pos1.type === 'live video' && P.pos2.type === 'text' && P.pos3.type === 'live video', [P.pos1.type, P.pos2.type, P.pos3.type]);
    ok('fb real: dates came from the shadow root', rec.status.diag.dateRoutes.shadow === 3 && rec.status.diag.shadowApi === true, rec.status.diag);
    ok('fb real: counters', P.pos3.reactions === 2 && P.pos3.comments === 0 && P.pos2.shares === 1 && P.pos2.comments === 0 && P.pos2.reactions === 0 && P.pos1.reactions === 0, [P.pos1, P.pos2, P.pos3].map((p) => [p.reactions, p.comments, p.shares]));
    ok('fb real: video link', /\/videos\/982736214850956\/$/.test(P.pos3.url), P.pos3.url);
    ok('fb real: two virtualised posts reported unreadable', rec.status.diag.unreadable === 2 && rec.status.diag.containers === 5, rec.status.diag);
    ok('fb real: stall notice detected', rec.status.diag.stalled === true);
  }
  {
    const t = makeWindow('https://www.instagram.com/exampleorg/', `<main>${fx('instagram_profile.html')}</main>`);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['instagram:exampleorg'];
    const P = rec.posts;
    const iso = (c) => new Date(P[c].ts).toISOString().slice(0, 10);
    const types = {}; for (const p of Object.values(P)) types[p.type] = (types[p.type] || 0) + 1;
    ok('ig real: 114 tiles', out.ok && Object.keys(P).length === 114, Object.keys(P).length);
    ok('ig real: header counts', rec.followers === 224 && rec.totalPosts === 293, [rec.followers, rec.totalPosts]);
    // the caption of DUZVOg6EtrZ announces events on 9 and 11 February; decoded date is 6 Feb 2026
    ok('ig real: decoded date matches caption', iso('DUZVOg6EtrZ') === '2026-02-06' && /9th February/.test(P.DUZVOg6EtrZ.text), [iso('DUZVOg6EtrZ'), P.DUZVOg6EtrZ.text]);
    ok('ig real: first tile in the saved page (the page was saved scrolled down, so newer rows are absent)', iso('DVugcHbEpAk') === '2026-03-11', iso('DVugcHbEpAk'));
    ok('ig real: types', types.reel === 26 && types.carousel === 2 && types.image === 86, types);
    ok('ig real: all exact dates', Object.values(P).every((p) => p.q === 'exact'));
  }

  // ---------- Instagram: quiet account still scrolls; nested scroll box is used ----------
  {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const code = (d) => { let id = (BigInt(Date.now() - d * DAY) - 1314220021721n) << 23n; let s = ''; while (id > 0n) { s = A[Number(id % 64n)] + s; id /= 64n; } return s; };
    const tile = (d) => `<a href="/quiet/p/${code(d)}/"><img alt="post"></a>`;
    // first screen: 12 posts, all about 200 days old; more arrive only when the box is scrolled
    const html = `<main><header>12 posts 5 followers</header><div id="box" style="overflow-y:auto">${Array.from({ length: 12 }, (_, i) => tile(200 + i)).join('')}</div></main>`;
    const t = makeWindow('https://www.instagram.com/quiet/', html);
    const w2 = t.w, box = w2.document.getElementById('box');
    Object.defineProperty(box, 'scrollHeight', { get: () => 5000, configurable: true });
    Object.defineProperty(box, 'clientHeight', { get: () => 800, configurable: true });
    let top = 0, batches = 0, intoView = 0;
    Object.defineProperty(box, 'scrollTop', { get: () => top, set: (v) => { top = v; if (batches < 2) { batches++; box.insertAdjacentHTML('beforeend', Array.from({ length: 12 }, (_, i) => tile(200 + batches * 12 + i)).join('')); } }, configurable: true });
    w2.Element.prototype.scrollIntoView = function () { intoView++; };
    w2.__SM.minPostsOverride = null; // real default
    const out = await w2.__SM.run(90);
    const rec = t.store.sm_accounts['instagram:quiet'];
    const mm = M.compute(rec);
    ok('ig quiet: kept scrolling past the first screen', out.ok && Object.keys(rec.posts).length >= 24, Object.keys(rec.posts).length);
    ok('ig quiet: last tile brought into view and scroll box driven', intoView > 0 && batches >= 1 && rec.status.diag.ownScrollBox === true && rec.status.diag.scrolledPx > 0, [intoView, batches, rec.status.diag]);
    ok('ig quiet: stops at window once 24 are read', rec.status.reason === 'cutoff', rec.status.reason);
    ok('ig quiet: zero in window, recent list filled', mm.inWindow === 0 && mm.recent.length === 12 && rec.status.diag.inWindow === 0, [mm.inWindow, mm.recent.length]);
  }

  // ---------- a feed that only keeps posts near the screen (how LinkedIn behaves) ----------
  const virtualFeed = (opts2) => {
    const t = makeWindow('https://www.linkedin.com/company/acme/posts/?feedView=all', '<main><div class="org-top-card">Acme 900 followers</div><div id="feed"></div></main>');
    const w2 = t.w, feed = w2.document.getElementById('feed');
    // 60 posts two days apart; every third one is short (250px), the rest tall (700px)
    const posts = Array.from({ length: opts2.count || 60 }, (_, i) => ({ i, id: (BigInt(Date.now() - (i * 2 + 0.5) * DAY) << 22n).toString(), h: i % 3 === 1 ? 250 : 700 }));
    let top = 0; for (const p of posts) { p.top = top; top += p.h; }
    const total = top;
    let y = 0, dir = 1;
    const paint = () => {
      const vis = posts.filter((p) => p.top < y + 768 && p.top + p.h > y && !(opts2.upOnly && opts2.upOnly.includes(p.i) && dir > 0));
      feed.innerHTML = vis.map((p) => `<div data-urn="urn:li:activity:${p.id}"><div class="update-components-text">post ${p.i}</div></div>`).join('');
    };
    Object.defineProperty(w2, 'scrollY', { get: () => y, configurable: true });
    Object.defineProperty(w2.document.documentElement, 'scrollHeight', { get: () => total, configurable: true });
    w2.scrollTo = (x, yy) => { dir = yy >= y ? 1 : -1; y = Math.max(0, Math.min(total - 768, yy)); paint(); };
    w2.scrollBy = (x, dy) => w2.scrollTo(0, y + dy);
    paint();
    return { t, w2, posts };
  };
  {
    const { t, w2, posts } = virtualFeed({});
    await w2.__SM.run(90);
    const rec = t.store.sm_accounts['linkedin:acme'];
    const got = new Set(Object.keys(rec.posts));
    const need = posts.filter((p) => p.i * 2 + 0.5 <= 91);          // everything newer than the scan cutoff
    ok('virtual feed: every post in range is read, short ones included', need.every((p) => got.has(p.id)), need.filter((p) => !got.has(p.id)).map((p) => p.i));
    ok('virtual feed: second pass ran and found nothing new', rec.status.diag.secondPassNew === 0 && rec.status.reason === 'cutoff', rec.status);
    // the same feed read the old way (jumps bigger than the screen, one pass) loses posts: this is the bug
    const b = virtualFeed({});
    b.w2.__SM.collectors.linkedin.stepRatio = 1.6; b.w2.__SM.collectors.linkedin.verifyPass = false;
    await b.w2.__SM.run(90);
    const gotB = new Set(Object.keys(b.t.store.sm_accounts['linkedin:acme'].posts));
    ok('virtual feed: big jumps do lose posts (the old behaviour)', need.some((p) => !gotB.has(p.id)), gotB.size);
    // a post that only shows up on the way back is caught by the second pass and reported
    const c = virtualFeed({ upOnly: [7] });
    await c.w2.__SM.run(90);
    const recC = c.t.store.sm_accounts['linkedin:acme'];
    ok('virtual feed: second pass recovers a dropped post and says so', !!recC.posts[c.posts[7].id] && recC.status.diag.secondPassNew === 1, recC.status.diag);
  }


  // ---------- a feed that ends inside the window must finish, not run until the time limit ----------
  {
    // only 12 posts exist (24 days): the feed ends long before the 90-day cutoff
    const { t, w2 } = virtualFeed({ count: 12 });
    const t0 = Date.now();
    await w2.__SM.run(90);
    const rec = t.store.sm_accounts['linkedin:acme'];
    ok('short feed: ends at the end of the feed quickly', rec.status.reason === 'end-of-feed' && Date.now() - t0 < 20000 && Object.keys(rec.posts).length === 12, [rec.status.reason, Date.now() - t0, Object.keys(rec.posts).length]);
  }
  // ---------- YouTube: grid shows no dates or views at all; every video is dated from its own page ----------
  {
    const ids = Array.from({ length: 30 }, (_, i) => 'vid' + String(i).padStart(8, '0'));
    const page = (i) => `<html><meta itemprop="datePublished" content="${new Date(Date.now() - i * 5 * DAY).toISOString()}"><script>{"viewCount":"${100 + i}"}</script></html>`;
    const run = async (tab, short) => {
      const item = (id) => `<ytd-rich-item-renderer><a href="${short ? '/shorts/' + id : '/watch?v=' + id}"></a><h3 title="Title ${id}">Title ${id}</h3></ytd-rich-item-renderer>`;
      const t = makeWindow(`https://www.youtube.com/@chan/${tab}`, `<div id="page-header">Chan 50 subscribers</div>${ids.map(item).join('')}`);
      const asked = [];
      t.w.fetch = async (u) => { const m = String(u).match(/v=([\w-]{11})/); if (!m) return { ok: false }; asked.push(m[1]); return { ok: true, text: async () => page(ids.indexOf(m[1])) }; };
      const out = await t.w.__SM.run(90);
      return { rec: t.store.sm_accounts['youtube:@chan'], asked, out };
    };
    const v = await run('videos', false);
    const P = v.rec.posts;
    ok('yt pages: looked up newest first and stopped once the window was covered', v.asked.length === 23 && v.asked[0] === ids[0] && v.rec.status.reason === 'cutoff', [v.asked.length, v.rec.status.reason]);
    ok('yt pages: exact dates and exact views', P[ids[3]].q === 'exact' && Math.round((Date.now() - P[ids[3]].ts) / DAY) === 15 && P[ids[3]].views === 103, P[ids[3]]);
    const mv = M.compute(v.rec);
    ok('yt pages: window count is right and nothing in range is undated', mv.inWindow === ids.filter((_, i) => M.windowDates(Date.now(), 90).includes(M.dayKey(Date.now() - i * 5 * DAY))).length && mv.inWindow >= 18, mv.inWindow);
    ok('yt pages: diagnostics name the route', v.rec.status.diag.dateRoutes.page === 23 && v.rec.status.diag.pageFailures === 0, v.rec.status.diag);
    const sh = await run('shorts', true);
    ok('yt pages: Shorts get dates too', Object.values(sh.rec.posts).filter((p) => p.type === 'short' && p.q === 'exact').length === 23 && M.compute(sh.rec).inWindow >= 18);
    // date-only publish dates and a blocked lookup
    const t = makeWindow('https://www.youtube.com/@chan/videos', `<ytd-rich-item-renderer><a href="/watch?v=aaaaaaaaaa1"></a><h3 title="A">A</h3></ytd-rich-item-renderer><ytd-rich-item-renderer><a href="/watch?v=aaaaaaaaaa2"></a><h3 title="B">B</h3></ytd-rich-item-renderer>`);
    t.w.fetch = async (u) => (/aaaaaaaaaa1/.test(u) ? { ok: true, text: async () => '{"publishDate":"2026-09-20","viewCount":"7"}' } : { ok: false });
    await t.w.__SM.run(90);
    const r2 = t.store.sm_accounts['youtube:@chan'];
    ok('yt pages: date-only publish date, failed lookup reported', new Date(r2.posts.aaaaaaaaaa1.ts).toISOString() === '2026-09-20T12:00:00.000Z' && r2.posts.aaaaaaaaaa2.ts == null && r2.status.diag.pageFailures === 1, [r2.posts.aaaaaaaaaa1, r2.status.diag]);
  }

  // ---------- Facebook: an unreadable date between two dated neighbours is inferred, and labelled ----------
  {
    const post = (pos, when) => `<div aria-posinset="${pos}"><div data-virtualized="false"><div data-ad-rendering-role="profile_name"><h2><a href="https://www.facebook.com/acme">Acme</a></h2></div>
      <a role="link" href="?__cft__[0]=x"><span><template shadowrootmode="closed">${when}</template></span></a><div data-ad-rendering-role="story_message">post ${pos}</div></div></div>`;
    const t = makeWindow('https://www.facebook.com/acme', `<div role="main">${post(1, '2 hours ago')}${post(2, 'no readable date')}${post(3, '6 hours ago')}${post(4, 'also unreadable')}</div>`);
    await t.w.__SM.run(90);
    const P = t.store.sm_accounts['facebook:acme'].posts;
    ok('fb inferred: midpoint of neighbours, labelled', P.pos2.q === 'inferred' && Math.abs(Date.now() - P.pos2.ts - 4 * 36e5) < 60000, P.pos2);
    ok('fb inferred: no neighbour on one side stays undated', P.pos4.ts == null && P.pos4.q === 'unknown', P.pos4);
    const m = M.compute(t.store.sm_accounts['facebook:acme']);
    ok('fb inferred: counted, and reported separately from approximate', m.inWindow === 3 && m.inferred === 1 && m.approx === 0 && m.undated === 1, [m.inWindow, m.inferred, m.approx, m.undated]);
    const d0 = new Date(SM.parseWhen('2 September', now).ts);
    ok('date without a time sits at noon', d0.getHours() === 12 && d0.getDate() === 2);
  }

  // ---------- reposts are listed, not counted ----------
  {
    const t1 = Date.UTC(2026, 9, 3, 6);
    const acc = { platform: 'linkedin', handle: 'x', scannedAt: t1, days: 30, posts: {
      a: { id: 'a', ts: t1 - DAY, q: 'exact', type: 'image' }, b: { id: 'b', ts: t1 - DAY + 13000, q: 'exact', type: 'repost' }, c: { id: 'c', ts: t1 - 2 * DAY, q: 'exact', type: 'repost' } } };
    const m = M.compute(acc), d = M.daily([acc]);
    ok('reposts: not in post count or chart, but listed', m.inWindow === 1 && m.reposts.length === 2 && d.grand === 1 && !m.byType.repost, [m.inWindow, m.reposts.length, d.grand]);
    const t = M.postsTable([acc]);
    ok('reposts: posts table says which rows are counted and why not', t.rows.map((r) => r.counted).sort().join() === 'no,no,yes' && t.rows.filter((r) => r.why === 'repost').length === 2, t.rows.map((r) => [r.counted, r.why]));
    ok('reposts: posts table carries the window and whether the scan covered it', / to /.test(t.rows[0].window) && t.rows[0].covers === 'yes' && M.postsTable([acc], { days: 60 }).rows[0].covers === 'no');
    const hdr = M.postsCsv([acc]).split('\r\n')[0];
    ok('reposts: csv header names the columns in plain words', /Counted,Not counted because/.test(hdr) && /Window,Scan covered the window/.test(hdr), hdr);
  }

  // ---------- daily series, time zones, weekly view, platform filter ----------
  const t0 = Date.UTC(2026, 9, 3, 6);
  const mk = (platform, offs, extra = {}) => Object.assign({ key: `${platform}:${platform}`, platform, handle: platform, url: `https://www.${platform}.com/${platform}/`, scannedAt: t0, days: 30, status: { reason: 'cutoff', complete: true, count: offs.length },
    posts: Object.fromEntries(offs.map((o, i) => [platform + i, { id: platform + i, ts: o == null ? null : t0 - o * DAY, q: 'exact', type: 'x', reactions: 4, comments: 1, shares: 0 }])) }, extra);
  {
    const fb = mk('facebook', [0, 0, 1, 5, 40, null], { followers: 100 }), li = mk('linkedin', [0, 29]);
    const d = M.daily([fb, li]);
    ok('daily length', d.dates.length === 30 && d.days === 30 && d.first === d.dates[0] && d.last === d.dates[29]);
    ok('daily totals', d.totals.facebook === 4 && d.totals.linkedin === 2 && d.grand === 6, d.totals);
    ok('daily last day stack', d.series.facebook[29] === 2 && d.series.linkedin[29] === 1 && d.perDayTotal[29] === 3 && d.max === 3);
    const csv = M.dailyCsv(d).split('\r\n');
    ok('daily csv', csv[0] === 'Date,Facebook,LinkedIn,Total' && csv.length === 32 && csv[31] === 'Total,4,2,6' && /^\d{4}-\d{2}-\d{2},/.test(csv[1]), [csv[0], csv[1], csv[31]]);
    ok('chart totals equal account totals', d.totals.facebook === M.compute(fb).inWindow && d.totals.linkedin === M.compute(li).inWindow);
    const wk = M.weekly(d);
    ok('weekly keeps every post', wk.unit === 'week' && wk.dates.length === 5 && wk.perDayTotal.reduce((a, b) => a + b, 0) === 6 && wk.series.facebook.reduce((a, b) => a + b, 0) === 4, wk.perDayTotal);
    const f = M.only(d, ['linkedin']);
    ok('filter hides a platform only in the view', f.platforms.join() === 'linkedin' && f.grand === 2 && d.grand === 6 && f.totals.facebook === 4);
    const m = M.compute(fb);
    ok('engagement per post and rate', m.avgEngagement === 5 && m.engagementRate === 0.05 && m.top.length === 4 && m.top[0].score === 5, [m.avgEngagement, m.engagementRate]);
    ok('weekday bars sum to window', m.weekdays.reduce((a, b) => a + b.n, 0) === m.inWindow);
    // one post at 15:00 UTC on 3 Oct is 4 Oct in Sydney and 3 Oct in Kolkata
    const one = { platform: 'facebook', handle: 'z', scannedAt: Date.UTC(2026, 9, 3, 16), days: 7, posts: { a: { id: 'a', ts: Date.UTC(2026, 9, 3, 15), q: 'exact', type: 'x' } } };
    const syd = M.compute(one, { tz: 'Australia/Sydney' }), kol = M.compute(one, { tz: 'Asia/Kolkata' });
    ok('time zone moves the day', syd.strip[6].date === '2026-10-04' && syd.strip[6].n === 1 && kol.strip[6].date === '2026-10-03' && kol.strip[6].n === 1, [syd.strip[6], kol.strip[6]]);
    ok('window is whole calendar days', syd.dates.length === 7 && syd.dates[0] === '2026-09-28' && M.windowDates(Date.UTC(2026, 9, 5), 3, 'Australia/Sydney').join() === '2026-10-03,2026-10-04,2026-10-05');
    ok('longer window than scanned is flagged', M.compute(fb, { days: 90 }).scannedDays === 30 && M.compute(fb, { days: 90 }).days === 90);
  }

  // ---------- dashboard ----------
  const openDash = async (st) => {
    const dom = new JSDOM(read('dashboard.html'), { url: 'https://ext.invalid/dashboard.html', runScripts: 'outside-only', pretendToBeVisual: true });
    const dw = dom.window;
    const sent = [];
    dw.chrome = { storage: { local: { get: async (k) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, st[x]])), set: async (o) => Object.assign(st, o), remove: async (k) => { for (const x of [].concat(k)) delete st[x]; } }, onChanged: { addListener() {} } },
      runtime: { sendMessage: async (m) => { sent.push(m); return { ok: true }; } } };
    dw.Blob = class { constructor(parts, o) { this.parts = parts; this.type = o && o.type; } };
    dw.URL.createObjectURL = () => 'blob:x'; dw.URL.revokeObjectURL = () => {};
    dw.confirm = () => true;
    dw.chrome.runtime.getManifest = () => JSON.parse(read('manifest.json'));
    dw.TextEncoder = TextEncoder; // jsdom does not provide it; browsers do
    for (const f of ['lib/urls.js', 'lib/metrics.js', 'lib/xlsx.js', 'lib/signature.js', 'dashboard.js']) dw.eval(read(f));
    await new Promise((r) => setTimeout(r, 40));
    const cap = { last: null, all: [] };
    dw.downloadBlob = (name, blob) => { const parts = blob.parts; cap.last = { name, text: parts.map((x) => (typeof x === 'string' ? x : '')).join(''), bytes: parts.find((x) => x && typeof x !== 'string' && x.length != null) }; cap.all.push(cap.last); };
    return { dw, doc: dw.document, sent, cap, st };
  };
  {
    // fresh install: nothing listed, nothing shown
    const { doc, dw, st, sent } = await openDash({});
    ok('fresh: no accounts, results hidden, scan disabled', doc.querySelectorAll('#list li').length === 0 && doc.getElementById('results').hidden && doc.getElementById('scanAll').disabled && !doc.getElementById('listEmpty').hidden);
    ok('fresh: link box is empty', doc.getElementById('link').value === '');
    await dw.addLinks('https://www.instagram.com/somebrand/\nfacebook.com/somebrand https://x.com/nope https://www.instagram.com/somebrand/?hl=en');
    ok('add: two added, duplicate and unsupported explained', st.sm_settings.accounts.length === 2 && doc.querySelectorAll('#list li').length === 2 && /Added 2 accounts/.test(doc.getElementById('addMsg').textContent) && /already in the list/.test(doc.getElementById('addMsg').textContent) && /supported/.test(doc.getElementById('addMsg').textContent), doc.getElementById('addMsg').textContent);
    ok('add: rows show "Not scanned yet"', [...doc.querySelectorAll('#list .pill')].every((p) => p.textContent === 'Not scanned yet'));
    doc.getElementById('scanAll').click();
    await new Promise((r) => setTimeout(r, 10));
    ok('scan all sends the listed accounts', sent.length === 1 && sent[0].type === 'SM_QUEUE_START' && sent[0].accounts.length === 2 && sent[0].days === 90, sent);
    doc.querySelector('#list li .danger').click();
    await new Promise((r) => setTimeout(r, 10));
    ok('remove: account leaves the list', st.sm_settings.accounts.length === 1 && doc.querySelectorAll('#list li').length === 1);
  }
  {
    const fb = mk('facebook', [0, 0, 1, 5, 40, null], { followers: 100 }), li = mk('linkedin', [0, 29]), stray = mk('youtube', [1]);
    const st = { sm_settings: { name: 'Acme Org', days: 30, tz: 'local', accounts: [fb, li].map((r) => ({ key: r.key, platform: r.platform, handle: r.handle, url: r.url })) },
      sm_accounts: { [fb.key]: fb, [li.key]: li, [stray.key]: stray } };
    const { doc, dw, cap } = await openDash(st);
    const svg = doc.querySelector('#chart svg');
    ok('dash: chart drawn, only listed accounts shown', !!svg && doc.querySelectorAll('#accounts details.acc').length === 2 && !doc.getElementById('results').hidden);
    ok('dash: bars = 3 fb days + 2 li days, legend swatches separate', svg.querySelectorAll('path[fill="#338ced"], path[fill="#00a888"]').length === 5 && svg.querySelectorAll('rect[fill="#338ced"], rect[fill="#00a888"]').length === 2 && svg.querySelectorAll('[fill="#d28e05"]').length === 0);
    ok('dash: summary tiles', doc.querySelectorAll('#tiles .tile').length === 6 && /^6$/.test(doc.querySelector('#tiles .tile b').textContent), doc.getElementById('tiles').textContent);
    ok('dash: chart table matches chart', doc.querySelectorAll('#chartTable tbody tr').length === 31 && /Total/.test(doc.querySelector('#chartTable tbody tr:last-child').textContent));
    ok('dash: footer version from manifest and lifetime count', doc.getElementById('version-tag').textContent === 'V' + JSON.parse(read('manifest.json')).version && doc.getElementById('total-posts').textContent === '9', [doc.getElementById('version-tag').textContent, doc.getElementById('total-posts').textContent]);
    const hit = svg.querySelectorAll('rect.hit')[29];
    hit.getBoundingClientRect = () => ({ left: 900, top: 100, width: 10, height: 200 });
    hit.dispatchEvent(new dw.MouseEvent('mousemove', { bubbles: true, clientX: 905, clientY: 150 }));
    ok('dash: hover shows a tooltip with each platform and the total', !doc.getElementById('tip').hidden && /Facebook\s*2/.test(doc.getElementById('tip').textContent) && /Total\s*3/.test(doc.getElementById('tip').textContent), doc.getElementById('tip').textContent);
    ok('dash: report name in chart title', /Acme Org: posts per day/.test(svg.textContent), svg.querySelector('text').textContent);
    ok('dash: format and weekday bars render as elements', doc.querySelectorAll('.bars .bar i').length >= 8 && !/\[object/.test(doc.body.textContent));
    ok('dash: overview has both accounts and a total row', doc.querySelectorAll('#overview tbody tr').length === 3);
    ok('dash: status pills', [...doc.querySelectorAll('#list .pill')].map((p) => p.textContent).join() === 'Scanned,Scanned');
    doc.getElementById('modeWeek').click();
    ok('dash: weekly view regroups', /per week/.test(doc.querySelector('#chart svg').textContent) && doc.getElementById('modeWeek').getAttribute('aria-pressed') === 'true');
    doc.querySelector('#chips button').click();
    ok('dash: chip hides a platform', doc.querySelectorAll('#chart svg path[fill="#338ced"]').length === 0 && doc.querySelector('#chips button').getAttribute('aria-pressed') === 'false');
    doc.querySelector('#chips button').click(); doc.getElementById('modeDay').click();
    dw.exportReport();
    ok('export: report named after the report name, with chart and totals', cap.last && /^acme-org-report_/.test(cap.last.name) && /<svg/.test(cap.last.text) && /Acme Org: social cadence report/.test(cap.last.text) && /<b>6<\/b>/.test(cap.last.text), cap.last && cap.last.name);
    ok('export: report is signed like the reviews scraper', /Made with <span class="heart">♥<\/span> by <a href="https:\/\/tools\.gauraverse\.com\/">Gaurav<\/a>/.test(cap.last.text) && /<meta name="author" content="Gaurav · tools\.gauraverse\.com">/.test(cap.last.text) && /Social Cadence Mapper V\d/.test(cap.last.text));
    ok('chart: on-screen chart is unsigned, export chart is signed', !/Gaurav/.test(doc.querySelector('#chart svg').textContent) && /Made with ♥ by Gaurav · tools\.gauraverse\.com/.test(dw.buildChart(dw.currentChart().d, true).textContent));
    doc.getElementById('csvDaily').click();
    ok('export: csv stays plain data (no signature row)', !/gauraverse/.test(cap.last.text));
    ok('export: per-day csv', /posts-per-day/.test(cap.last.name) && /Date,Facebook,LinkedIn,Total/.test(cap.last.text));
    doc.getElementById('csvSummary').click();
    ok('export: summary csv has engagement rate as a percentage', /Engagement rate \(%\)/.test(cap.last.text) && /Facebook,facebook,100,4,/.test(cap.last.text) && /,5,5,/.test(cap.last.text), cap.last.text.slice(0, 600));
    doc.getElementById('xlsxAll').click();
    ok('export: Excel workbook downloaded', /^acme-org-social-cadence_.*\.xlsx$/.test(cap.last.name) && cap.last.bytes && cap.last.bytes.length > 2000, cap.last && cap.last.name);
    fs.writeFileSync(path.join(os.tmpdir(), 'scm-test.xlsx'), Buffer.from(cap.last.bytes));
    const py = require('child_process').spawnSync('python3', [path.join(__dirname, 'check_xlsx.py'), path.join(os.tmpdir(), 'scm-test.xlsx')], { encoding: 'utf8' });
    ok('export: Excel workbook opens and holds the right numbers (openpyxl)', py.status === 0 && /OK/.test(py.stdout), py.stdout + py.stderr);
    // widening the window beyond what was scanned must be flagged, not silently shown as quiet
    const sel = doc.getElementById('days'); sel.value = '90'; sel.dispatchEvent(new dw.Event('change'));
    ok('dash: wider window asks for a rescan', [...doc.querySelectorAll('#list .pill')].every((p) => p.textContent === 'Scan again') && /Scan again to cover the whole window/.test(doc.getElementById('accounts').textContent));
  }
  {
    // nothing about any particular organisation ships in the extension itself
    const shipped = ['dashboard.js', 'dashboard.html', 'popup.js', 'popup.html', 'background.js', 'lib/urls.js', 'lib/metrics.js', 'manifest.json'].map(read).join('\n');
    ok('no built-in account links', !/DEFAULT_URLS|facebook\.com\/(?!\*)[a-z]+\/?['"]/i.test(shipped.replace(/for example [^.']+/g, '')) && !/value="https?:/.test(read('dashboard.html')));
  }

  // ---------- scan saved under the list entry; popup scans add themselves ----------
  {
    const tile = `<a href="/brand/p/DUZVOg6EtrZ/"><img alt="x"></a>`;
    const t = makeWindow('https://www.instagram.com/brand/', `<main><header>3 posts 9 followers</header>${tile}</main>`);
    await t.w.__SM.run(90, 'instagram:brand-from-list');
    ok('queue scan saved under the list key', !!t.store.sm_accounts['instagram:brand-from-list'] && t.store.sm_settings.accounts.some((a) => a.key === 'instagram:brand-from-list'));
    const t2 = makeWindow('https://www.instagram.com/Brand/?hl=en', `<main><header>3 posts 9 followers</header>${tile}</main>`);
    await t2.w.__SM.run(90);
    ok('popup scan adds the account to the list', !!t2.store.sm_accounts['instagram:brand'] && t2.store.sm_settings.accounts.length === 1 && t2.store.sm_settings.accounts[0].url === 'https://www.instagram.com/Brand/', t2.store.sm_settings);
  }

  // ---------- CSV formula guard ----------
  {
    const csv = M.toCsv([['=HYPERLINK("http://x")', '+91 98', '-3 days', '@cmd', 'plain', -4, 12.5]]);
    ok('csv: text that Excel would run as a formula is kept as text', csv === `"'=HYPERLINK(""http://x"")",'+91 98,'-3 days,'@cmd,plain,-4,12.5`, csv);
  }

  // ---------- probable repeats (Facebook) ----------
  {
    const t1 = Date.UTC(2026, 9, 3, 6);
    const acc = { platform: 'facebook', handle: 'x', scannedAt: t1, days: 30, posts: {
      pos1: { id: 'pos1', ts: t1 - 3600e3, q: 'exact', type: 'reel', url: 'https://www.facebook.com/reel/1/', text: '' },
      pos2: { id: 'pos2', ts: t1 - 3600e3, q: 'exact', type: 'reel', url: 'https://www.facebook.com/reel/1/', text: '', repeatOf: 'pos1' },
      pos3: { id: 'pos3', ts: t1 - 2 * DAY, q: 'exact', type: 'photo', url: 'https://www.facebook.com/photo/?fbid=2', text: 'Hub' } } };
    const each = M.compute(acc), once = M.compute(acc, { repeats: 'once' });
    ok('repeats: counted each time by default, once when asked, always listed', each.inWindow === 3 && once.inWindow === 2 && each.repeats.length === 1 && once.repeats.length === 1 && M.daily([acc], { repeats: 'once' }).grand === 2);
    ok('repeats: posts table says why', M.postsTable([acc], { repeats: 'once' }).rows.find((r) => r.id === 'pos2').why === 'repeat');
  }
  {
    const post = (pos, when, body, link, extra = '') => `<div aria-posinset="${pos}"><div data-virtualized="false"><div data-ad-rendering-role="profile_name"><h2><a href="https://www.facebook.com/acme">Acme</a></h2></div>
      <a role="link" href="?__cft__[0]=x"><span><template shadowrootmode="closed">${when}</template></span></a><div data-ad-rendering-role="story_message">${body}</div>${link}${extra}</div></div>`;
    const reel = '<a href="https://www.facebook.com/reel/1549492220554653/?s=single_unit&__cft__[0]=z"></a>';
    const html = `<div role="main">${post(1, '2 hours ago', '', reel)}${post(2, '2 hours ago', '', reel)}${post(3, '3 hours ago', 'Different', reel)}
      ${post(4, '5 hours ago', 'Watch our talk', '', '<div data-ad-rendering-role="meta">youtube.com</div><video></video>')}</div>`;
    const t = makeWindow('https://www.facebook.com/acme', html);
    await t.w.__SM.run(90);
    const P = t.store.sm_accounts['facebook:acme'].posts;
    ok('fb repeats: same day, same link, same (empty) caption flagged; a different caption is not', P.pos2.repeatOf === 'pos1' && !P.pos1.repeatOf && !P.pos3.repeatOf, [P.pos1.repeatOf, P.pos2.repeatOf, P.pos3.repeatOf]);
    ok('fb format: a shared link stays "link" even when it renders a player', P.pos4.type === 'link', P.pos4.type);
  }

  // ---------- Instagram: read from the data the web app loads ----------
  const igItem = (code, daysAgo, o = {}) => Object.assign({ code, taken_at: Math.floor((Date.now() - daysAgo * DAY) / 1000), media_type: 1, product_type: 'feed', like_count: 10, comment_count: 2, caption: { text: 'Caption ' + code }, user: { username: 'brand' } }, o);
  const igWindow = (routes) => {
    const t = makeWindow('https://www.instagram.com/brand/', '<main><header>1 posts 1 followers</header></main>');
    const asked = [];
    t.w.fetch = async (u, init) => {
      asked.push({ u: String(u), headers: init && init.headers });
      for (const [re, fn] of routes) { const m = String(u).match(re); if (m) { const r = fn(m); return r.__http ? { ok: false, status: r.__http, headers: { get: () => 'text/html' } } : { ok: true, headers: { get: () => 'application/json' }, json: async () => r }; } }
      return { ok: false, status: 404, headers: { get: () => 'text/html' } };
    };
    t.w.__SM.minPostsOverride = null;
    return { t, asked };
  };
  {
    const profile = { data: { user: { id: '42', edge_followed_by: { count: 1234 }, edge_owner_to_timeline_media: { count: 300, edges: [
      { node: { shortcode: 'P0', taken_at_timestamp: Math.floor((Date.now() - 1 * DAY) / 1000), __typename: 'GraphSidecar', edge_liked_by: { count: 50 }, edge_media_to_comment: { count: 5 }, pinned_for_users: [{ id: '42' }], edge_media_to_caption: { edges: [{ node: { text: 'Pinned one' } }] } } }] } } } };
    // 40 posts, 3 days apart, in pages of 12
    const items = Array.from({ length: 40 }, (_, i) => igItem('C' + i, i * 3 + 0.5, i % 4 === 0 ? { media_type: 2, product_type: 'clips', play_count: 900 } : i % 4 === 1 ? { media_type: 8 } : {}));
    const { t, asked } = igWindow([
      [/web_profile_info\/\?username=brand/, () => profile],
      [/feed\/user\/42\/\?count=12(?:&max_id=(\d+))?/, (m) => { const from = Number(m[1] || 0); return { status: 'ok', items: items.slice(from, from + 12), more_available: from + 12 < items.length, next_max_id: String(from + 12) }; }]
    ]);
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['instagram:brand'];
    const mm = M.compute(rec);
    ok('ig data: scan ends at the window without scrolling', out.ok && rec.status.reason === 'cutoff' && rec.status.diag.source === 'data' && rec.status.diag.scrolledPx === 0, rec.status);
    ok('ig data: pages requested with the web app id, stopped after the window', asked.filter((a) => /feed\/user/.test(a.u)).length === 3 && asked.every((a) => a.headers && a.headers['x-ig-app-id'] === '936619743392459'), asked.map((a) => a.u));
    ok('ig data: followers and post total from the profile', rec.followers === 1234 && rec.totalPosts === 300, [rec.followers, rec.totalPosts]);
    ok('ig data: likes, comments, plays and formats', rec.posts.C0.type === 'reel' && rec.posts.C0.views === 900 && rec.posts.C1.type === 'carousel' && rec.posts.C2.type === 'image' && rec.posts.C2.reactions === 10 && rec.posts.C2.comments === 2 && Math.abs(mm.avgEngagement - (30 * 12 + 55) / 31) < 1e-9 && rec.posts.P0.reactions === 50, [rec.posts.C0, mm.avgEngagement]);
    ok('ig data: pinned post kept but not used to decide where to stop; window count right', rec.posts.P0.pinned === true && mm.inWindow === 30 + 1, mm.inWindow);
    ok('ig data: exact times', Object.values(rec.posts).every((p) => p.q === 'exact'));
  }
  {
    // the data route refuses (logged out / rate limited): fall back to the grid and say so
    const { t } = igWindow([[/web_profile_info/, () => ({ __http: 401 })]]);
    t.w.document.querySelector('main').insertAdjacentHTML('beforeend', '<a href="/brand/p/DUZVOg6EtrZ/"><img alt="grid post"></a>');
    const out = await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['instagram:brand'];
    ok('ig fallback: grid used when the data route fails, reason recorded', out.ok && /^page/.test(rec.status.diag.source) && /401/.test(rec.status.diag.data.error) && rec.posts.DUZVOg6EtrZ, rec.status.diag);
  }

  // ---------- hidden tab: pause, then carry on ----------
  {
    const t = makeWindow('https://www.linkedin.com/company/acme/posts/', `<main><div class="org-top-card">Acme 5 followers</div>${[1, 2, 3].map((i) => `<div data-urn="urn:li:activity:${(BigInt(Date.now() - i * DAY) << 22n).toString()}"><div class="update-components-text">p${i}</div></div>`).join('')}</main>`);
    let hidden = true, hiddenCalls = 0;
    Object.defineProperty(t.w.document, 'hidden', { get: () => hidden, configurable: true });
    const origSleep = t.w.__SM.sleep;
    t.w.__SM.sleep = async (ms) => { if (hidden && ++hiddenCalls >= 3) hidden = false; return origSleep(1); };
    const msgs = [];
    t.w.chrome.runtime.sendMessage = (m) => { msgs.push(m); return Promise.resolve({}); };
    await t.w.__SM.run(90);
    const rec = t.store.sm_accounts['linkedin:acme'];
    ok('hidden tab: scan pauses, reports it, then completes', hiddenCalls >= 3 && msgs.some((m) => m.type === 'SM_PROGRESS' && m.paused) && Object.keys(rec.posts).length === 3 && rec.status.reason !== 'hidden', [hiddenCalls, rec.status.reason]);
  }

  // ---------- login walls ----------
  {
    const t = makeWindow('https://www.instagram.com/accounts/login/?next=/brand/', '<form id="loginForm"><input name="username" type="text"></form>');
    const out = await t.w.__SM.run(90);
    ok('login wall: clear message instead of an empty scan', !out.ok && /Log in to Instagram/.test(out.error), out);
    const t2 = makeWindow('https://www.linkedin.com/authwall?trk=x', '<main></main>');
    const out2 = await t2.w.__SM.run(90);
    ok('login wall: LinkedIn authwall', !out2.ok && /Log in to LinkedIn/.test(out2.error), out2);
  }

  // ---------- lifetime counter ----------
  {
    const tile = (c) => `<a href="/brand/p/${c}/"><img alt="x"></a>`;
    const t = makeWindow('https://www.instagram.com/brand/', `<main><header>3 posts</header>${tile('DUZVOg6EtrZ')}${tile('DUZTBANkuKJ')}</main>`);
    await t.w.__SM.run(90);
    await t.w.__SM.run(90);
    ok('lifetime: a post counts once however often it is rescanned', t.store.sm_lifetime.posts === 2, t.store.sm_lifetime);
  }

  // ---------- scan queue (background service worker) ----------
  {
    const vm = require('vm');
    const st = {};
    const log = { windows: [], updates: [], removed: [], alarms: {}, sent: [] };
    const listeners = {};
    const chromeFake = {
      storage: { local: { get: async (k) => Object.fromEntries([].concat(k).map((x) => [x, st[x] && JSON.parse(JSON.stringify(st[x]))])), set: async (o) => { for (const [k, v] of Object.entries(o)) st[k] = JSON.parse(JSON.stringify(v)); } } },
      alarms: { create: async (n, o) => { log.alarms[n] = o; }, clear: async (n) => { delete log.alarms[n]; return true; }, onAlarm: { addListener: (f) => { listeners.alarm = f; } } },
      windows: { create: async (o) => { log.windows.push(o); return { id: 7, tabs: [{ id: 70 }] }; }, remove: async (id) => { log.removed.push('w' + id); }, update: async () => ({}) },
      tabs: { update: async (id, o) => { log.updates.push(o.url); return {}; }, get: async (id) => { if (log.tabGone) throw new Error('No tab'); return { id, url: 'https://consent.youtube.com/m?continue=x' }; }, remove: async () => {}, sendMessage: async (id, m) => { log.sent.push(m); }, create: async () => ({ id: 71 }), onRemoved: { addListener: (f) => { listeners.removed = f; } } },
      runtime: { onMessage: { addListener: (f) => { listeners.msg = f; } } }
    };
    const ctxBg = vm.createContext({ chrome: chromeFake, console, setTimeout, URL, Date, Math, JSON, Promise, globalThis: null, __SM_FAST: true });
    ctxBg.globalThis = ctxBg;
    ctxBg.importScripts = (f) => vm.runInContext(read(f), ctxBg);
    vm.runInContext(read('background.js'), ctxBg);
    const send = (msg, tabId) => new Promise((res) => listeners.msg(msg, tabId ? { tab: { id: tabId } } : {}, res));
    const accounts = [{ key: 'facebook:acme', url: 'https://www.facebook.com/acme' }, { key: 'youtube:@acme', url: 'https://www.youtube.com/@acme/videos' }];
    const r = await send({ type: 'SM_QUEUE_START', accounts, days: 60 });
    ok('queue: starts in its own window with a watchdog alarm', r.ok && r.count === 4 && log.windows[0].url === 'https://www.facebook.com/acme/' && log.alarms['sm-watchdog'].periodInMinutes === 0.5, [r, log.windows, log.alarms]);
    const hello = await send({ type: 'SM_HELLO' }, 70);
    ok('queue: the scan tab is told to start, with the account key', hello.autostart && hello.key === 'facebook:acme' && hello.days === 60, hello);
    ok('queue: other tabs are not', !(await send({ type: 'SM_HELLO' }, 99)).autostart);
    await send({ type: 'SM_PROGRESS', count: 37 }, 70);
    st.sm_queue.lastBeat = 0; // make the next beat due
    await send({ type: 'SM_PROGRESS', count: 41 }, 70);
    ok('queue: progress stored for the dashboard', st.sm_queue.progress === 41);
    await send({ type: 'SM_DONE', ok: true, count: 41 }, 70);
    ok('queue: moves to the next page', st.sm_queue.idx === 1 && log.updates.pop() === 'https://www.youtube.com/@acme/videos');
    // page goes silent (consent screen): the watchdog moves on and says where it was stuck
    st.sm_queue.lastBeat = Date.now() - 4 * 60000;
    await listeners.alarm({ name: 'sm-watchdog' });
    const res1 = st.sm_queue.results[1];
    ok('queue: silent page skipped by the watchdog with a reason', st.sm_queue.idx === 2 && !res1.ok && /did not respond/.test(res1.error) && /consent\.youtube\.com/.test(res1.error), res1);
    // paused (hidden) pages are not skipped
    await send({ type: 'SM_PROGRESS', count: 3, paused: true }, 70);
    st.sm_queue.lastBeat = Date.now() - 4 * 60000;
    await listeners.alarm({ name: 'sm-watchdog' });
    ok('queue: a paused page is left alone', st.sm_queue.idx === 2 && st.sm_queue.running);
    // a channel without a Shorts tab is not a failure
    await send({ type: 'SM_DONE', ok: false, error: "Open the channel's Videos, Shorts or Live tab, then scan." }, 70);
    ok('queue: missing YouTube tab is a soft result', st.sm_queue.results[2].soft === true);
    // stop: whole queue ends, window closed, alarm cleared
    await send({ type: 'SM_QUEUE_STOP' });
    ok('queue: stop ends everything', !st.sm_queue.running && st.sm_queue.aborted && log.sent.some((m) => m.type === 'SM_STOP') && log.removed.includes('w7') && !log.alarms['sm-watchdog'], st.sm_queue);
    // closing the scan window aborts
    await send({ type: 'SM_QUEUE_START', accounts: accounts.slice(0, 1), days: 30 });
    await listeners.removed(70);
    ok('queue: closing the scan window aborts the queue', !st.sm_queue.running && st.sm_queue.aborted);
  }
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
