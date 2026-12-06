// Entry point: runs a scan on request (popup) or automatically (scan-all queue).
(() => {
  const SM = globalThis.__SM;
  if (!SM || SM.mainLoaded) return;
  SM.mainLoaded = true;
  let running = false;

  const pick = () => Object.entries(SM.collectors).find(([, c]) => c.match());
  const send = (msg) => { try { const p = chrome.runtime.sendMessage(msg); if (p && p.catch) p.catch(() => {}); } catch (e) {} };

  let badge = null;
  const showBadge = (text, done) => {
    if (!badge) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;background:#070B14;color:#E6F1FF;font:13px/1.4 system-ui,sans-serif;padding:10px 12px;border:1px solid #33E0FF;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.4);display:flex;gap:10px;align-items:center;max-width:340px';
      const span = document.createElement('span');
      const btn = document.createElement('button');
      btn.textContent = 'Stop';
      btn.style.cssText = 'background:transparent;color:#FF5D73;border:1px solid #FF5D73;border-radius:6px;padding:2px 8px;cursor:pointer;font:inherit';
      btn.addEventListener('click', () => { SM.stop = true; });
      badge.append(span, btn);
      document.documentElement.appendChild(badge);
    }
    badge.firstChild.textContent = text;
    badge.lastChild.style.display = done ? 'none' : '';
    if (done) { const b = badge; badge = null; setTimeout(() => b.remove(), 6000); }
  };

  async function save(platform, info, res, days, keyOverride) {
    // The key ties this scan to an entry in the dashboard's account list. Queue scans pass the
    // entry's key; a scan started from the popup derives it from the page address.
    const parsed = globalThis.SMUrls ? SMUrls.parse(location.href) : { ok: false };
    const sameSite = parsed.ok && parsed.platform === platform;
    const key = keyOverride || (sameSite ? parsed.key : `${platform}:${info.handle}`.toLowerCase());
    const data = await chrome.storage.local.get(['sm_accounts', 'sm_settings']);
    const store = data.sm_accounts || {};
    const settings = data.sm_settings || {};
    settings.accounts = settings.accounts || [];
    if (!settings.accounts.some((a) => a.key === key)) {
      settings.accounts.push({ key, platform, handle: sameSite ? parsed.handle : info.handle, url: sameSite ? parsed.url : location.href });
      await chrome.storage.local.set({ sm_settings: settings });
    }
    const prev = store[key] || {};
    const diag = res.diag || {};
    const status = { reason: res.reason, complete: (res.reason === 'cutoff' || res.reason === 'end-of-feed') && !diag.unreadable, count: Object.keys(res.posts).length, at: res.now, diag };
    let posts = res.posts;
    const sections = Object.assign({}, prev.sections);
    let feed = prev.feed;
    if (platform === 'youtube') {
      // keep other tabs' items, replace this tab's
      posts = {};
      for (const [id, p] of Object.entries(prev.posts || {})) if (p.type !== info.section) posts[id] = p;
      Object.assign(posts, res.posts);
      sections[info.section] = status;
      feed = Object.assign({}, prev.feed, info.feed);
      for (const [id, f] of Object.entries(feed)) if (posts[id]) { posts[id].ts = f.ts; posts[id].q = 'exact'; }
    }
    const rec = {
      key, platform, handle: info.handle, url: location.href,
      followers: info.followers != null ? info.followers : prev.followers,
      totalPosts: info.totalPosts != null ? info.totalPosts : prev.totalPosts,
      scannedAt: res.now, days, status, posts,
      version: (() => { try { return chrome.runtime.getManifest().version; } catch (e) { return ''; } })()
    };
    if (platform === 'youtube') { rec.sections = sections; rec.feed = feed; }
    store[key] = rec;
    // lifetime counter shown in the footer: posts this computer has mapped, never reduced by
    // clearing results; a post counts once however often it is rescanned
    const life = (await chrome.storage.local.get('sm_lifetime')).sm_lifetime || { posts: 0 };
    const fresh = Object.keys(res.posts).filter((id) => !(prev.posts && prev.posts[id])).length;
    life.posts = (life.posts || 0) + fresh;
    await chrome.storage.local.set({ sm_accounts: store, sm_lifetime: life });
    return { key, status };
  }
  SM.save = save;

  async function run(days, keyOverride) {
    if (running) return;
    running = true;
    let out;
    try {
      const hit = pick();
      if (!hit) throw new Error('This site is not supported.');
      const [platform, c] = hit;
      showBadge('Cadence Mapper: starting…');
      const NAMES = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn' };
      if (SM.loginWall(platform)) throw new Error(`Log in to ${NAMES[platform]} in this browser, then scan again.`);
      const info = await c.init();
      if (info.error) throw new Error(info.error);
      const res = await SM.scan(c, {
        days, info,
        onProgress: (n) => { showBadge(`Cadence Mapper: ${n} posts found…`); send({ type: 'SM_PROGRESS', count: n, platform }); },
        onHidden: (n) => { showBadge(`Cadence Mapper: paused at ${n} posts. Bring this tab to the front to continue.`); send({ type: 'SM_PROGRESS', count: n, platform, paused: true }); },
        onVisible: (n) => { showBadge(`Cadence Mapper: ${n} posts found…`); }
      });
      const saved = await save(platform, info, res, days, keyOverride);
      try { console.info('[CadenceMapper]', platform, info.handle, res.reason, JSON.stringify(res.diag)); } catch (e) {}
      out = { type: 'SM_DONE', ok: true, platform, key: saved.key, count: saved.status.count, status: saved.status };
      const inWin = res.diag.inWindow;
      const newest = Math.max(0, ...Object.values(res.posts).map((p) => p.ts || 0));
      showBadge(inWin || !newest
        ? `Cadence Mapper: saved ${saved.status.count} posts, ${inWin} in the last ${days} days.`
        : `Cadence Mapper: no posts in the last ${days} days. The newest is from ${new Date(newest).toLocaleDateString()}. Read the latest ${saved.status.count} for reference.`, true);
    } catch (e) {
      out = { type: 'SM_DONE', ok: false, error: String((e && e.message) || e), url: location.href };
      showBadge(`Cadence Mapper: ${out.error}`, true);
    } finally {
      running = false;
    }
    send(out);
    return out;
  }
  SM.run = run;

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg) return;
      if (msg.type === 'SM_START') {
        if (running) sendResponse({ ok: false, error: 'A scan is already running on this tab.' });
        else { run(msg.days || 90); sendResponse({ ok: true }); }
      } else if (msg.type === 'SM_STOP') { SM.stop = true; sendResponse({ ok: true }); }
      else if (msg.type === 'SM_PING') sendResponse({ ok: true, running });
    });
    try {
      chrome.runtime.sendMessage({ type: 'SM_HELLO' }).then((r) => {
        if (r && r.autostart) setTimeout(() => run(r.days || 90, r.key), 3500);
      }).catch(() => {});
    } catch (e) {}
  }
})();
