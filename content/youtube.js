// YouTube: channel Videos / Shorts / Live tabs.
// Dates come from three places, best first:
//   feed - the channel's public feed: exact dates for the newest 15 uploads
//   page - each video's own page: exact publish date and view count (one lookup per video,
//          newest first, stopping once the window is covered). Shorts have no date in the
//          grid at all, so this is the only way to date them.
//   grid - "3 weeks ago" under the thumbnail: approximate; used only for videos clearly older
//          than the window, where the exact day does not matter.
(() => {
  const SM = globalThis.__SM;
  if (!SM || SM.collectors.youtube) return;
  const TAB_KIND = { videos: 'video', shorts: 'short', streams: 'live' };
  const DAY = 864e5;
  let tried, lookups, failures, failRun, routes, pageMeta;

  const lookup = async (id) => {
    try {
      const res = await fetch(`/watch?v=${id}`, { credentials: 'include' });
      if (!res.ok) return null;
      const html = await res.text();
      const d = html.match(/itemprop="datePublished"\s+content="([^"]+)"/) || html.match(/"publishDate":"([^"]+)"/) || html.match(/"uploadDate":"([^"]+)"/);
      if (!d) return null;
      const ts = /^\d{4}-\d{2}-\d{2}$/.test(d[1]) ? Date.parse(d[1] + 'T12:00:00Z') : Date.parse(d[1]);
      if (isNaN(ts)) return null;
      const v = html.match(/"viewCount":"(\d+)"/) || html.match(/itemprop="interactionCount"\s+content="(\d+)"/);
      return { ts, views: v ? Number(v[1]) : null };
    } catch (e) { return null; }
  };

  SM.collectors.youtube = {
    match: () => /(^|\.)youtube\.com$/.test(location.hostname),
    delay: 900,
    reset() { tried = new Set(); lookups = 0; failures = 0; failRun = 0; routes = { feed: 0, page: 0, grid: 0 }; pageMeta = {}; },
    diag() { return { pageLookups: lookups, pageFailures: failures, dateRoutes: routes, tiles: document.querySelectorAll('ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer').length }; },
    async init() {
      const m = location.pathname.match(/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)(?:\/([^/?]+))?/);
      if (!m) return { error: 'Open a YouTube channel page (Videos, Shorts or Live tab).' };
      const section = TAB_KIND[m[2]];
      if (!section) return { error: 'Open the channel\'s Videos, Shorts or Live tab, then scan.' };
      const info = { handle: decodeURIComponent(m[1]), section, feed: {} };
      const head = document.querySelector('#page-header, yt-page-header-renderer, ytd-c4-tabbed-header-renderer');
      const ht = SM.spaced(head);
      const sub = ht.match(/(\d[\d.,]*[KMB]?)\s+subscribers?/i);
      if (sub) info.followers = SM.parseCount(sub[1]);
      const vids = ht.match(/(\d[\d.,]*[KMB]?)\s+videos?\b/i);
      if (vids) info.totalPosts = SM.parseCount(vids[1]);
      try {
        const cands = [
          (document.querySelector('link[rel="canonical"]') || {}).href,
          (document.querySelector('link[type="application/rss+xml"]') || {}).href,
          (document.querySelector('meta[itemprop="identifier"], meta[itemprop="channelId"]') || {}).content,
          location.pathname
        ].filter(Boolean).join(' ');
        const cid = (cands.match(/UC[\w-]{22}/) || [])[0];
        if (cid) {
          const res = await fetch(`/feeds/videos.xml?channel_id=${cid}`, { credentials: 'omit' });
          if (res.ok) {
            const xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
            for (const e of Array.from(xml.getElementsByTagName('entry'))) {
              const id = (e.getElementsByTagName('yt:videoId')[0] || {}).textContent;
              const pub = (e.getElementsByTagName('published')[0] || {}).textContent;
              const st = e.getElementsByTagName('media:statistics')[0];
              const ts = Date.parse(pub);
              if (id && !isNaN(ts)) info.feed[id] = { ts, views: st ? parseInt(st.getAttribute('views'), 10) : null };
            }
          }
        }
      } catch (e) { /* feed is optional */ }
      return info;
    },
    async collect(ctx) {
      if (!tried) this.reset();
      const pending = [];
      const items = document.querySelectorAll('ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer');
      for (const el of items) {
        if (el.closest('[hidden]')) continue;
        const a = el.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
        if (!a) continue;
        const href = a.getAttribute('href') || '';
        const idm = href.match(/[?&]v=([\w-]{11})/) || href.match(/\/shorts\/([\w-]{11})/);
        if (!idm) continue;
        const id = idm[1];
        const isShort = /\/shorts\//.test(href);
        const tEl = el.querySelector('#video-title, #video-title-link, h3');
        const title = SM.clip((tEl && (tEl.getAttribute('title') || SM.spaced(tEl))) || a.getAttribute('title') || a.getAttribute('aria-label') || '');
        // visible text plus accessibility labels, which carry "23 views 2 years ago" in some layouts
        const txt = SM.spaced(el) + ' ' + Array.from(el.querySelectorAll('[aria-label]')).map((x) => x.getAttribute('aria-label')).join(' ');
        const vm = txt.match(/(\d[\d.,]*[KMB]?)\s+views?\b/i);
        let views = vm ? SM.parseCount(vm[1]) : /no views/i.test(txt) ? 0 : null;
        let when = SM.parseAgo(txt, ctx.now);
        const f = ctx.info.feed && ctx.info.feed[id];
        if (f) { when = { ts: f.ts, q: 'exact' }; if (views == null) views = f.views; }
        const pm = pageMeta[id];
        if (pm) { when = { ts: pm.ts, q: 'exact' }; if (pm.views != null) views = pm.views; }
        ctx.add({
          id, platform: 'youtube',
          type: isShort ? 'short' : ctx.info.section,
          url: isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
          text: title, views,
          ts: when ? when.ts : null, q: when ? when.q : 'unknown'
        });
        if (tried.has(id)) continue;
        if (f) { tried.add(id); routes.feed++; continue; }
        // an approximate date far outside the window is good enough; everything else is looked up
        if (when && when.ts < ctx.cutoff - 45 * DAY) { tried.add(id); routes.grid++; continue; }
        pending.push(id);
      }
      for (const id of pending) {
        if (SM.stop || ctx.reached() || failRun >= 5 || lookups >= 600) break;
        tried.add(id); lookups++;
        const meta = await lookup(id);
        if (meta) { failRun = 0; routes.page++; pageMeta[id] = meta; ctx.add({ id, ts: meta.ts, q: 'exact', views: meta.views }); }
        else { failures++; failRun++; }
        ctx.tick();
        await SM.sleep(SM.delayOverride != null ? SM.delayOverride : 150);
      }
    }
  };
})();
