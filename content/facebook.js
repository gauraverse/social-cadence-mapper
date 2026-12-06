// Facebook: page timeline. Built against a real dump of the page feed (Oct 2026):
//  - each post is a div[aria-posinset]; off-screen posts are emptied (data-virtualized="true")
//  - the timestamp ("3 hours ago", "10 June", "6 June 2025") sits in a CLOSED SHADOW ROOT inside
//    a header link, so it is invisible to ordinary DOM reads
//  - counters sit inside the Like / Comment / Share buttons, with per-reaction aria-labels
//    such as "Like: 2 people"
// The "Featured" carousel has no aria-posinset, so it is never counted.
(() => {
  const SM = globalThis.__SM;
  if (!SM || SM.collectors.facebook) return;
  const POST_RE = /\/(posts|videos|reel|reels|photos|permalink)\/([\w.-]+)|[?&](story_fbid|fbid)=([\w.-]+)/;
  const REACT_RE = /^(Like|Love|Care|Haha|Wow|Sad|Angry):\s*([\d.,]+[KM]?)\s+(?:person|people)/i;
  const role = (el, r) => el.querySelector(`[data-ad-rendering-role="${r}"]`);
  const rendered = (el) => !!role(el, 'profile_name') || SM.spaced(el).length > 20;

  const buttonCount = (el, r) => {
    const m = role(el, r);
    const btn = m && m.closest('[role="button"]');
    const t = btn ? SM.spaced(btn) : '';
    return /^\d[\d.,]*[KM]?$/.test(t) ? SM.parseCount(t) : null;
  };

  // Three routes to a post's date, tried in order:
  //  shadow  - the timestamp text inside the link's closed shadow root (the normal case)
  //  light   - plain text or aria-label on a link (older layouts, shared posts)
  //  tooltip - hover the timestamp link and read the full date from the tooltip it opens
  const stampLinks = (el) => Array.from(el.querySelectorAll('a[href]')).filter((a) => !/\/stories\//.test(a.getAttribute('href') || ''));
  const findWhen = async (el, now) => {
    const links = stampLinks(el);
    for (const a of links) {
      const w = SM.parseWhen(SM.shadowText(a), now);
      if (w) return Object.assign(w, { route: 'shadow' });
    }
    for (const a of links) {
      for (const c of [SM.spaced(a), a.getAttribute('aria-label')]) { const w = SM.parseWhen(c, now); if (w) return Object.assign(w, { route: 'light' }); }
    }
    const tw = document.createTreeWalker(el, 4);
    let i = 0;
    for (let n = tw.nextNode(); n && i < 80; n = tw.nextNode()) {
      if (!n.nodeValue.trim() || (n.parentElement && n.parentElement.closest('[aria-hidden="true"]'))) continue;
      i++;
      const w = SM.parseWhen(n.nodeValue, now);
      if (w) return Object.assign(w, { route: 'light' });
    }
    const lb = el.querySelector('a[href] [aria-labelledby]');
    const a = lb && lb.closest('a');
    if (a && SM.delayOverride == null) {
      try {
        for (const type of ['pointerover', 'mouseover', 'pointerenter', 'mouseenter']) a.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
        for (let k = 0; k < 6; k++) {
          await SM.sleep(150);
          const tip = document.getElementById(lb.getAttribute('aria-labelledby')) || document.querySelector('[role="tooltip"]');
          const w = tip && SM.parseWhen(SM.spaced(tip), now);
          if (w) { a.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, view: window })); return Object.assign(w, { route: 'tooltip' }); }
        }
        a.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, view: window }));
      } catch (e) {}
    }
    return null;
  };

  // "5 d" and "2 w" are only accurate to the day or week. Hovering the timestamp makes Facebook
  // show the full date in a tooltip; read it when possible (bounded, real runs only).
  const exactFromTooltip = async (el, now) => {
    const lb = el.querySelector('a[href] [aria-labelledby]');
    const a = lb ? lb.closest('a') : stampLinks(el).find((x) => SM.parseWhen(SM.shadowText(x), now));
    if (!a) return null;
    try {
      for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter']) a.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      for (let k = 0; k < 6; k++) {
        await SM.sleep(150);
        const tips = [lb && document.getElementById(lb.getAttribute('aria-labelledby')), ...document.querySelectorAll('[role="tooltip"]')].filter(Boolean);
        for (const tip of tips) { const w = SM.parseWhen(SM.spaced(tip), now); if (w && w.q === 'exact') return w; }
      }
    } catch (e) {} finally {
      try { for (const type of ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']) a.dispatchEvent(new MouseEvent(type, { bubbles: true, view: window })); } catch (e) {}
    }
    return null;
  };
  const normUrl = (u) => (u ? u.replace(/[?&](__cft__\[0\]|__tn__|s|comment_id|set|mibextid|rdid|ref)=[^&]*/g, '').replace(/[?&]$/, '') : '');

  let done, tries, unreadable, undatedSamples, routes, tooltipBudget;
  SM.collectors.facebook = {
    match: () => /(^|\.)facebook\.com$/.test(location.hostname),
    delay: 350,
    idleLimit: 40, // about 15 seconds of no new posts before concluding the feed has ended
    reset() { done = new Set(); tries = {}; unreadable = 0; undatedSamples = []; routes = { shadow: 0, light: 0, tooltip: 0, sharpened: 0 }; tooltipBudget = 120; },
    diag() {
      return { containers: document.querySelectorAll('[aria-posinset]').length, unreadable, undatedSamples, dateRoutes: routes, shadowApi: SM.shadowApi(),
        stalled: /taking longer than expected/i.test(SM.spaced(document.body).slice(-4000)) };
    },
    async init() {
      const segs = location.pathname.split('/').filter(Boolean);
      let handle = segs[0] || '';
      if (handle === 'profile.php') handle = new URLSearchParams(location.search).get('id') || '';
      if (!handle || /^(watch|groups|marketplace|login|reel|stories|events|gaming)$/i.test(handle)) {
        return { error: 'Open a Facebook Page\'s main timeline, then scan.' };
      }
      const info = { handle };
      const f = SM.spaced(document.querySelector('[role="main"]') || document.body).slice(0, 6000).match(/(\d[\d.,]*[KM]?)\s+followers/i);
      if (f) info.followers = SM.parseCount(f[1]);
      return info;
    },
    async collect(ctx) {
      if (!done) this.reset();
      for (const el of document.querySelectorAll('[aria-posinset]')) {
        const pos = el.getAttribute('aria-posinset');
        if (done.has(pos) || !rendered(el)) continue;
        done.add(pos);
        const full = SM.spaced(el);
        const head = SM.spaced(role(el, 'profile_name'));
        let when = await findWhen(el, ctx.now);
        if (when) routes[when.route]++;
        if (when && when.q === 'approx' && tooltipBudget > 0 && SM.delayOverride == null) {
          tooltipBudget--;
          const exact = await exactFromTooltip(el, ctx.now);
          if (exact && Math.abs(exact.ts - when.ts) < 8 * 864e5) { when = Object.assign(exact, { route: when.route }); routes.sharpened++; }
        }
        if (!when && undatedSamples.length < 5) undatedSamples.push(SM.clip(full.replace(/(Facebook\s+){3,}/g, ''), 160));

        let url = null, kind = null;
        for (const a of el.querySelectorAll('a[href]')) {
          const href = a.href || a.getAttribute('href') || '';
          const m = href.match(POST_RE);
          if (!m || /\/stories\//.test(href)) continue;
          kind = m[1] || m[3];
          url = href.split(/[?&]__cft__/)[0].replace(/[?&]$/, '');
          break;
        }
        const photos = el.querySelectorAll('a[href*="/photo"] img, a[href*="/photos/"] img').length;
        // Order matters: a shared YouTube link can render an inline <video> once it starts
        // loading, so the link preview is checked before the generic video element.
        let type = 'text';
        if (/\bwas live\b/i.test(head)) type = 'live video';
        else if (/reel/.test(kind || '')) type = 'reel';
        else if (kind === 'videos') type = 'video';
        else if (photos > 1) type = 'photo album';
        else if (photos === 1 || /photos|fbid/.test(kind || '')) type = 'photo';
        else if (role(el, 'meta') && !el.querySelector('a[href*="/videos/"], a[href*="/reel/"]')) type = 'link';
        else if (el.querySelector('video')) type = 'video';

        let reactions = 0, sawReaction = false;
        for (const r of el.querySelectorAll('[aria-label]')) {
          const m = (r.getAttribute('aria-label') || '').match(REACT_RE);
          if (m) { reactions += SM.parseCount(m[2]) || 0; sawReaction = true; }
        }
        if (!sawReaction) {
          const all = full.match(/All reactions:\s*(\d[\d.,]*[KM]?)(?![\w.,])/i);
          reactions = all ? SM.parseCount(all[1]) : buttonCount(el, 'like_button');
        }
        let comments = buttonCount(el, 'comment_button');
        let shares = buttonCount(el, 'share_button');
        // text fallbacks only for layouts without the button markers ("1 Comment as …" is the comment box, not a count)
        if (comments == null && !role(el, 'comment_button')) { const m = full.match(/(\d[\d.,]*[KM]?)\s+comments?\b(?!\s+as\b)/i); if (m) comments = SM.parseCount(m[1]); }
        if (shares == null && !role(el, 'share_button')) { const m = full.match(/(\d[\d.,]*[KM]?)\s+shares?\b/i); if (m) shares = SM.parseCount(m[1]); }
        const vw = full.match(/(\d[\d.,]*[KM]?)\s+(?:views|plays)\b/i);
        const msg = role(el, 'story_message') || el.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');

        ctx.add({
          id: `pos${pos}`, platform: 'facebook', type, url,
          text: SM.clip(msg ? SM.spaced(msg) : ''),
          // in the recognised layout a button with no number beside it means zero;
          // if the buttons are not found at all the value stays unknown rather than zero
          reactions: reactions == null ? (role(el, 'like_button') ? 0 : null) : reactions,
          comments: comments == null ? (role(el, 'comment_button') ? 0 : null) : comments,
          shares: shares == null ? (role(el, 'share_button') ? 0 : null) : shares,
          views: vw ? SM.parseCount(vw[1]) : null,
          ts: when ? when.ts : null, q: when ? when.q : 'unknown'
        });
      }
    },
    // The feed is newest-first, so a post Facebook gave no readable date for still lies between
    // its neighbours. When both neighbours are dated and close together, use the midpoint and
    // mark the date as inferred.
    finish(all) {
      const DAY = 864e5;
      const list = all.filter((p) => /^pos\d+$/.test(p.id)).sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)));
      // Probable repeats: same day, same format, same caption, and the same link (or, with no
      // caption, at least the same link). Flagged for review; the dashboard decides whether to count them.
      const seen = new Map();
      for (const p of list) {
        if (!p.ts) continue;
        const day = new Date(p.ts).toDateString();
        const u = normUrl(p.url);
        if (!p.text && !u) continue;
        const key = [day, p.type, p.text || '', u].join('|');
        if (seen.has(key)) p.repeatOf = seen.get(key); else seen.set(key, p.id);
      }
      list.forEach((p, i) => {
        if (p.ts) return;
        const prev = list.slice(Math.max(0, i - 3), i).reverse().find((x) => x.ts && x.q !== 'inferred');
        const next = list.slice(i + 1, i + 4).find((x) => x.ts && x.q !== 'inferred');
        if (prev && next && prev.ts >= next.ts && prev.ts - next.ts <= 3 * DAY) { p.ts = Math.round((prev.ts + next.ts) / 2); p.q = 'inferred'; }
      });
    },
    // Walk the feed one unread post at a time so no virtualised post is skipped.
    async scroll() {
      const next = Array.from(document.querySelectorAll('[aria-posinset]')).find((el) => !done.has(el.getAttribute('aria-posinset')));
      if (!next) { window.scrollTo(0, document.documentElement.scrollHeight); return; }
      const pos = next.getAttribute('aria-posinset');
      tries[pos] = (tries[pos] || 0) + 1;
      if (tries[pos] > 6) { done.add(pos); unreadable++; return; }
      if (next.scrollIntoView) next.scrollIntoView({ block: 'center' });
      const step = SM.delayOverride != null ? SM.delayOverride : 250;
      for (let i = 0; i < 10 && !rendered(next); i++) await SM.sleep(step);
    }
  };
})();
