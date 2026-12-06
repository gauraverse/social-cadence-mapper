// Shared helpers for all collectors. Attached to globalThis.__SM.
(() => {
  if (globalThis.__SM) return;
  const SM = (globalThis.__SM = { collectors: {}, stop: false, delayOverride: null });
  const DAY = 864e5;

  SM.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  SM.text = (el) => (el ? (el.innerText !== undefined ? el.innerText : el.textContent) || '' : '');
  // Text of an element with a space between every text node, so that neighbouring
  // counters ("15" next to "4 comments") can never run together into "154 comments".
  SM.spaced = (el) => {
    if (!el) return '';
    const out = [];
    const tw = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { const t = n.nodeValue.trim(); if (t) out.push(t); }
    return out.join(' ');
  };
  // Facebook keeps post timestamps inside closed shadow roots, which page scripts cannot
  // read. Extensions can, through chrome.dom.openOrClosedShadowRoot (Chrome 88+).
  SM.shadowApi = () => typeof chrome !== 'undefined' && !!(chrome.dom && chrome.dom.openOrClosedShadowRoot);
  SM.shadowRootOf = (el) => {
    try { if (SM.shadowApi()) { const r = chrome.dom.openOrClosedShadowRoot(el); if (r) return r; } } catch (e) {}
    try { if (el.openOrClosedShadowRoot) return el.openOrClosedShadowRoot; } catch (e) {} // Firefox
    return el.shadowRoot || null;
  };
  // Text hidden in shadow roots at or below el (empty string if there is none).
  SM.shadowText = (el) => {
    if (!el) return '';
    const out = [];
    const nodes = [el, ...el.querySelectorAll('*')];
    for (const n of nodes.slice(0, 40)) { const r = SM.shadowRootOf(n); if (r) { const t = (r.textContent || '').trim(); if (t) out.push(t); } }
    return out.join(' ');
  };
  // Captions are kept up to 600 characters; Facebook's "… See more" stub is dropped.
  SM.clip = (s, n = 600) => {
    const t = String(s || '').replace(/\s+/g, ' ').replace(/\s*…\s*See (more|less)\s*$/i, '…').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  };
  SM.jitter = (base, spread) => Math.round(base + Math.random() * spread);

  // A login page or wall instead of the account: the scan cannot read anything useful.
  SM.loginWall = (platform) => {
    const path = location.pathname;
    if (platform === 'instagram') return /^\/accounts\/(login|emailsignup)/.test(path) || (!!document.querySelector('form#loginForm, input[name="username"][type="text"]') && !document.querySelector('header'));
    if (platform === 'facebook') return /^\/(login|checkpoint)/.test(path) || (!!document.querySelector('form#login_form, form[action*="/login/"]') && !document.querySelector('[aria-posinset], [role="main"] h1'));
    if (platform === 'linkedin') return /^\/(authwall|login|checkpoint|uas\/login)/.test(path) || !!document.querySelector('form.login__form, a[href*="/login"][data-tracking-control-name*="join"]') && !document.querySelector('main [data-urn], .org-top-card');
    return false;
  };
  SM.hash = (s) => {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  };

  // "1.2K" -> 1200, "3,456" -> 3456, "35K" -> 35000, "No" -> 0
  SM.parseCount = (s) => {
    if (s == null) return null;
    const str = String(s).replace(/\u00a0/g, ' ');
    const m = str.match(/(\d[\d.,]*)([KMB])?(?![a-z])/i);
    if (!m) return /\bno\b/i.test(str) ? 0 : null;
    const num = m[1].replace(/[.,]+$/, '');
    const suf = (m[2] || '').toUpperCase();
    let n;
    if (suf) n = parseFloat(num.replace(/,/g, ''));
    else n = parseFloat(num.replace(/[.,](?=\d{3}(\D|$))/g, ''));
    if (isNaN(n)) return null;
    const mult = { K: 1e3, M: 1e6, B: 1e9 }[suf] || 1;
    return Math.round(n * mult);
  };

  const UNIT_MS = { s: 1e3, m: 6e4, h: 36e5, d: DAY, w: 7 * DAY, mo: 30.44 * DAY, y: 365.25 * DAY };
  const unitKey = (u) => {
    u = u.toLowerCase();
    if (/^(s|secs?|seconds?)$/.test(u)) return 's';
    if (/^(m|mins?|minutes?)$/.test(u)) return 'm';
    if (/^(h|hrs?|hours?)$/.test(u)) return 'h';
    if (/^(d|days?)$/.test(u)) return 'd';
    if (/^(w|wks?|weeks?)$/.test(u)) return 'w';
    if (/^(mo|mos|months?)$/.test(u)) return 'mo';
    if (/^(y|yrs?|years?)$/.test(u)) return 'y';
    return null;
  };

  // Finds "3 weeks ago" anywhere inside a longer text (YouTube).
  SM.parseAgo = (text, now = Date.now()) => {
    const m = String(text || '').match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i);
    if (!m) return null;
    return { ts: now - parseInt(m[1], 10) * UNIT_MS[unitKey(m[2])], q: 'approx' };
  };

  const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

  // Strict: the whole string must be a timestamp ("3d", "2w", "5mo", "Yesterday at 10:00",
  // "September 12 at 4:00 PM", "12 September 2025"). Returns null for anything else.
  SM.parseWhen = (raw, now = Date.now()) => {
    if (!raw) return null;
    let s = String(raw).replace(/\u00a0/g, ' ').replace(/[•·]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s || s.length > 48) return null;
    s = s.replace(/\s*(edited|public|shared with public)\s*$/i, '').trim();
    if (/^(just now|now)$/i.test(s)) return { ts: now, q: 'approx' };
    if (/^yesterday(\s+at\s+[\d:.\sapmAPM]+)?$/i.test(s)) return { ts: now - DAY, q: 'approx' };
    const m = s.match(/^(\d+)\s*([a-z]+)(?:\s+ago)?$/i);
    if (m) {
      const k = unitKey(m[2]);
      if (k) return { ts: now - parseInt(m[1], 10) * UNIT_MS[k], q: /^(s|m|h)$/.test(k) ? 'exact' : 'approx' };
    }
    // absolute date
    const clean = s.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, '').replace(/\s+at\s+/i, ' ');
    if (!MONTH_RE.test(clean) || !/\d/.test(clean)) return null;
    const tm = clean.match(/\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?/i);
    let datePart = (tm ? clean.replace(tm[0], ' ') : clean).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    const residual = datePart.replace(MONTH_RE, '').replace(/\d+(st|nd|rd|th)?/gi, '').replace(/[.\s]/g, '');
    if (residual) return null;
    datePart = datePart.replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
    const hasYear = /\b(19|20)\d{2}\b/.test(datePart);
    const time = tm ? tm[0].replace(/\./g, '') : '12:00';
    const build = (y) => Date.parse(`${datePart}${hasYear ? '' : ' ' + y} ${time}`.trim());
    const y = new Date(now).getFullYear();
    let t = build(y);
    if (isNaN(t)) return null;
    if (!hasYear && t > now + DAY) t = build(y - 1);
    if (isNaN(t)) return null;
    return { ts: t, q: 'exact' };
  };

  // Instagram shortcode -> media id -> creation time.
  // IDs are time-sorted: top 41 bits = ms since Instagram's epoch (1314220021721).
  const IG_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  SM.igShortcodeToTs = (code, now = Date.now()) => {
    if (!code) return null;
    let id = 0n;
    for (const ch of String(code).slice(0, 11)) {
      const i = IG_ALPHA.indexOf(ch);
      if (i < 0) return null;
      id = id * 64n + BigInt(i);
    }
    const ts = Number((id >> 23n) + 1314220021721n);
    return ts > 1.28e12 && ts < now + DAY ? ts : null;
  };

  // LinkedIn activity / ugcPost / share id -> creation time (top 41 bits = unix ms).
  SM.liIdToTs = (idStr, now = Date.now()) => {
    try {
      const ts = Number(BigInt(idStr) >> 22n);
      return ts > 1.0e12 && ts < now + DAY ? ts : null;
    } catch (e) {
      return null;
    }
  };

  // Scrolls past the last item read. Works whether the page itself scrolls or the feed sits in
  // its own scrolling box: the item is brought into view, any scrollable ancestor is pushed to
  // its end, and the window is moved as well.
  SM.scroller = null;
  SM.scrollPast = (el) => {
    const before = window.scrollY + (SM.scroller ? SM.scroller.scrollTop : 0);
    if (el) {
      try { el.scrollIntoView({ block: 'end' }); } catch (e) {}
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        if (p.scrollHeight > p.clientHeight + 40 && /(auto|scroll|overlay)/.test(getComputedStyle(p).overflowY)) { SM.scroller = p; break; }
      }
    }
    if (SM.scroller) { try { SM.scroller.scrollTop = SM.scroller.scrollHeight; } catch (e) {} }
    try { window.scrollBy(0, Math.max(600, window.innerHeight * 1.5)); } catch (e) {}
    return window.scrollY + (SM.scroller ? SM.scroller.scrollTop : 0) - before;
  };

  // Scroll-and-collect loop. collector.collect(ctx) is called repeatedly; it calls ctx.add(post).
  // Feeds on these sites only keep posts near the screen in the page, so the loop moves in
  // steps smaller than one screen and reads twice per step; a jump bigger than the screen
  // can pass over a short post without it ever being rendered.
  SM.scan = async (collector, opts) => {
    const now = Date.now();
    // one spare day, so the earliest calendar day of the window is fully covered in any time zone
    const cutoff = now - (opts.days + 1) * DAY;
    const posts = new Map();
    const order = [];
    const maxMs = opts.maxMs || 15 * 60000;
    const maxItems = opts.maxItems || 2000;
    const idleLimit = collector.idleLimit || 8;
    // Always read at least this many posts, so an account that has gone quiet still shows
    // its most recent activity instead of stopping on the first screen.
    const minPosts = SM.minPostsOverride != null ? SM.minPostsOverride : opts.minPosts != null ? opts.minPosts : 24;
    const delay = SM.delayOverride != null ? SM.delayOverride : collector.delay || 1100;
    const stepPx = () => Math.max(200, window.innerHeight * (collector.stepRatio || 0.8));
    const reached = () => {
      const dated = order.map((id) => posts.get(id)).filter((p) => p.ts && !p.pinned);
      const tail = dated.slice(-4);
      return tail.length >= 4 && dated.length >= minPosts && tail.every((p) => p.ts < cutoff);
    };
    const ctx = {
      now, cutoff, info: opts.info || {}, reached,
      tick() { if (opts.onProgress) opts.onProgress(posts.size); },
      add(p) {
        if (!p || !p.id) return;
        const ex = posts.get(p.id);
        if (!ex) { posts.set(p.id, p); order.push(p.id); return; }
        for (const k of Object.keys(p)) {
          if (p[k] == null || p[k] === '') continue;
          if (k === 'text' && ex.text && String(ex.text).length >= String(p.text).length) continue; // keep the fuller caption
          if ((k === 'ts' || k === 'q') && ex.q === 'exact' && p.q !== 'exact') continue;
          if (k === 'q' && p.q === 'unknown') continue;
          ex[k] = p[k];
        }
      }
    };
    let t0 = Date.now();
    let idle = 0, lastH = -1, lastN = -1, reason = '', moved = 0, hiddenMs = 0;
    SM.stop = false;
    SM.scroller = null;
    if (collector.reset) collector.reset();

    // Chrome stops lazy loading and slows timers in a tab that is not on screen, so a scan in
    // a hidden tab would end early and look complete. Pause instead, and say why.
    const waitVisible = async () => {
      if (!document.hidden) return true;
      const p0 = Date.now();
      while (document.hidden && !SM.stop) {
        if (opts.onHidden) opts.onHidden(posts.size);
        await SM.sleep(1000);
        if (hiddenMs + (Date.now() - p0) > 10 * 60000) break;
      }
      const spent = Date.now() - p0;
      hiddenMs += spent; t0 += spent; // paused time does not count towards the time limit
      if (opts.onVisible) opts.onVisible(posts.size);
      return !document.hidden;
    };

    // Collectors that can read the site's own data (Instagram) do so first; the scroll loop
    // below only runs if that is unavailable or incomplete.
    let source = 'page';
    if (collector.fetchAll) {
      let r = null;
      try { r = await collector.fetchAll(ctx, { waitVisible }); } catch (e) { r = { done: false, error: String(e && e.message || e) }; }
      if (r && r.done) { reason = r.reason; source = 'data'; }
      else if (r && r.error) source = 'page (data unavailable: ' + r.error + ')';
    }

    if (!reason) {
    try { window.scrollTo(0, 0); } catch (e) {}
    await SM.sleep(Math.min(delay, 600));
    for (;;) {
      if (!(await waitVisible())) { reason = 'hidden'; break; }
      await collector.collect(ctx);
      if (reached()) { reason = 'cutoff'; break; }
      if (SM.stop) { reason = 'stopped'; break; }
      if (Date.now() - t0 > maxMs) { reason = 'timeout'; break; }
      if (posts.size >= maxItems) { reason = 'max-items'; break; }
      const sc = SM.scroller;
      const h = document.documentElement.scrollHeight + (sc ? sc.scrollHeight : 0);
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 60 &&
        (!sc || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 60);
      // Idle = nothing new and the page stopped growing. Counting starts at the bottom of the page and
      // carries on through the small nudge back up below (otherwise the nudge would reset it forever).
      const noGrowth = posts.size === lastN && h === lastH;
      if (noGrowth && (atBottom || idle > 0)) idle++; else idle = 0;
      if (idle >= idleLimit) { reason = 'end-of-feed'; break; }
      lastN = posts.size; lastH = h;
      if (collector.beforeScroll) collector.beforeScroll();
      try {
        // a small step back up every few idle rounds re-triggers lazy loaders that have stalled
        if (idle > 0 && idle % 3 === 0) { window.scrollBy(0, -700); await SM.sleep(Math.min(delay, 300)); }
        if (collector.scroll) await collector.scroll(ctx);
        else {
          const y0 = window.scrollY;
          window.scrollBy(0, stepPx());
          moved += Math.abs(window.scrollY - y0);
        }
        if (collector.scrolled) { moved += collector.scrolled; collector.scrolled = 0; }
      } catch (e) {}
      ctx.tick();
      await SM.sleep(delay / 2);
      await collector.collect(ctx); // mid-step read: catches posts that render briefly
      await SM.sleep(delay / 2);
    }
    }

    // Second pass, back up the page, for feeds known to drop posts while scrolling.
    // Whatever it finds that the first pass missed is added and reported.
    let secondPassNew = null;
    if (collector.verifyPass && source === 'page' && (reason === 'cutoff' || reason === 'end-of-feed') && !SM.stop) {
      const before = posts.size;
      const tV = Date.now();
      let lastY = -1, stuck = 0;
      for (;;) {
        const y = window.scrollY + (SM.scroller ? SM.scroller.scrollTop : 0);
        if (y <= 0 || SM.stop || Date.now() - tV > maxMs / 2) break;
        if (!(await waitVisible())) break;
        if (y === lastY) { if (++stuck > 3) break; } else stuck = 0;
        lastY = y;
        try { window.scrollBy(0, -stepPx()); if (SM.scroller) SM.scroller.scrollTop -= stepPx(); } catch (e) {}
        await SM.sleep(delay / 2);
        await collector.collect(ctx);
        ctx.tick();
      }
      await collector.collect(ctx);
      secondPassNew = posts.size - before;
    }

    const all = order.map((id) => posts.get(id));
    if (collector.finish) collector.finish(all, ctx);
    const diag = Object.assign({ source, hiddenSeconds: Math.round(hiddenMs / 1000), collected: all.length, dated: all.filter((p) => p.ts).length, seconds: Math.round((Date.now() - t0) / 1000), scrolledPx: Math.round(moved), ownScrollBox: !!SM.scroller, inWindow: all.filter((p) => p.ts && p.ts >= cutoff).length },
      secondPassNew == null ? {} : { secondPassNew }, collector.diag ? collector.diag() : {});
    return { posts: Object.fromEntries(posts), reason, now, cutoff, diag };
  };
})();
