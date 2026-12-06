// LinkedIn: company page Posts tab. Dates are decoded from each post's activity id.
(() => {
  const SM = globalThis.__SM;
  if (!SM || SM.collectors.linkedin) return;
  const URN_RE = /urn:li:(activity|ugcPost|share):(\d{15,20})/;
  const SEL = '[data-urn^="urn:li:activity:"],[data-urn^="urn:li:ugcPost:"],[data-urn^="urn:li:share:"],[data-id^="urn:li:activity:"]';

  SM.collectors.linkedin = {
    match: () => /(^|\.)linkedin\.com$/.test(location.hostname),
    delay: 900,
    stepRatio: 0.5,   // half a screen per step: LinkedIn only keeps posts near the screen in the page
    verifyPass: true, // then walk back up and pick up anything the way down missed
    async init() {
      const m = location.pathname.match(/^\/(company|school|showcase|in)\/([^/]+)/);
      if (!m) return { error: 'Open a LinkedIn company page\'s Posts tab, then scan.' };
      const info = { handle: decodeURIComponent(m[2]) };
      const top = document.querySelector('.org-top-card, [class*="top-card"], main') || document.body;
      const f = SM.spaced(top).match(/(\d[\d.,]*[KMB]?)\s+followers/i);
      if (f) info.followers = SM.parseCount(f[1]);
      return info;
    },
    beforeScroll() {
      for (const b of document.querySelectorAll('button')) {
        if (/^\s*show more results\s*$/i.test(SM.text(b))) { try { b.click(); } catch (e) {} }
      }
    },
    _read(el, urnType, id, ctx) {
      const ts = SM.liIdToTs(id, ctx.now);
      const full = SM.spaced(el);
      const body = el.querySelector('.update-components-text, .feed-shared-update-v2__description, .feed-shared-inline-show-more-text, [class*="commentary"]');
      let type = 'text';
      if (el.querySelector('video, .update-components-linkedin-video, [class*="linkedin-video"]')) type = 'video';
      else if (el.querySelector('.update-components-document, [class*="document-container"], iframe[title*="ocument"]')) type = 'document';
      else if (el.querySelector('.update-components-poll, [class*="components-poll"]')) type = 'poll';
      else if (el.querySelector('.update-components-image, [class*="update-components-image"], .feed-shared-image')) type = 'image';
      else if (el.querySelector('.update-components-article, [class*="update-components-article"]')) type = 'article';
      const repost = /\breposted this\b/i.test(full.slice(0, 200));
      const rEl = el.querySelector('.social-details-social-counts__reactions-count, [class*="reactions-count"]');
      let reactions = rEl ? SM.parseCount(SM.spaced(rEl)) : null;
      if (reactions == null) {
        const rb = el.querySelector('[aria-label*=" reaction"]');
        if (rb) reactions = SM.parseCount(rb.getAttribute('aria-label'));
      }
      const cm = full.match(/(\d[\d.,]*[KM]?)\s+comments?\b/i);
      const rp = full.match(/(\d[\d.,]*[KM]?)\s+reposts?\b/i);
      const urn = `urn:li:${urnType}:${id}`;
      ctx.add({
        id, platform: 'linkedin', type: repost ? 'repost' : type,
        url: `https://www.linkedin.com/feed/update/${urn}/`,
        text: SM.clip(body ? SM.text(body) : ''),
        reactions, comments: cm ? SM.parseCount(cm[1]) : null, shares: rp ? SM.parseCount(rp[1]) : null,
        ts, q: ts ? 'exact' : 'unknown'
      });
    },
    collect(ctx) {
      let found = 0;
      for (const el of document.querySelectorAll(SEL)) {
        if (el.parentElement && el.parentElement.closest(SEL)) continue;
        const m = (el.getAttribute('data-urn') || el.getAttribute('data-id') || '').match(URN_RE);
        if (!m) continue;
        this._read(el, m[1], m[2], ctx);
        found++;
      }
      if (found) return;
      // Fallback for layouts without data-urn: find post ids inside links.
      for (const a of document.querySelectorAll('a[href*="urn:li:activity:"], a[href*="urn%3Ali%3Aactivity%3A"], a[href*="-activity-"]')) {
        let href = a.getAttribute('href') || '';
        try { href = decodeURIComponent(href); } catch (e) {}
        const alt = href.match(/-activity-(\d{15,20})/);
        const m = href.match(URN_RE) || (alt ? ['', 'activity', alt[1]] : null);
        if (!m) continue;
        const box = a.closest('article, [role="article"], li, section') || a.parentElement;
        this._read(box, m[1], m[2], ctx);
      }
    }
  };
})();
