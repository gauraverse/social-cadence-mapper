// Instagram: profile posts.
// First choice: the same data Instagram's own web app loads for the profile (exact time,
// format, likes, comments and plays for every post), read page by page at a human pace.
// Fallback: the profile grid, where each post's date is decoded from its shortcode; the grid
// shows no likes or comments, so those stay blank on that route.
(() => {
  const SM = globalThis.__SM;
  if (!SM || SM.collectors.instagram) return;
  const RESERVED = /^(p|reel|reels|explore|accounts|direct|stories|tv|about|developer|legal|challenge)$/i;
  const APP_ID = '936619743392459'; // instagram.com's public web app id, sent by the site itself
  const HEADERS = { 'x-ig-app-id': APP_ID, 'x-requested-with': 'XMLHttpRequest', accept: '*/*' };
  let apiDiag = {};

  const getJson = async (url) => {
    const res = await fetch(url, { credentials: 'include', headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers && res.headers.get ? res.headers.get('content-type') || '' : 'application/json';
    if (!/json|javascript/.test(type)) throw new Error('not JSON (login page?)');
    return res.json();
  };

  const kindOf = (mediaType, productType, typename) => {
    if (mediaType === 8 || typename === 'GraphSidecar' || typename === 'XDTGraphSidecar') return 'carousel';
    if (mediaType === 2 || /Video/.test(typename || '')) return productType === 'clips' ? 'reel' : 'video';
    return 'image';
  };
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

  // An item from /api/v1/feed/user/<id>/
  const fromItem = (it, handle) => {
    const code = it.code;
    if (!code || !it.taken_at) return null;
    const type = kindOf(it.media_type, it.product_type);
    const hidden = !!it.like_and_view_counts_disabled;
    return {
      id: code, platform: 'instagram', type,
      url: `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${code}/`,
      text: SM.clip(it.caption && it.caption.text),
      ts: it.taken_at * 1000, q: 'exact',
      reactions: hidden ? null : num(it.like_count),
      comments: num(it.comment_count),
      views: type === 'reel' || type === 'video' ? num(it.play_count) ?? num(it.ig_play_count) ?? num(it.view_count) ?? num(it.video_view_count) : null,
      pinned: (Array.isArray(it.timeline_pinned_user_ids) && it.timeline_pinned_user_ids.length > 0) || !!it.is_pinned || undefined,
      collab: it.user && it.user.username && it.user.username.toLowerCase() !== handle ? it.user.username : undefined
    };
  };
  // A node from web_profile_info (first 12 posts)
  const fromNode = (n) => {
    if (!n || !n.shortcode || !n.taken_at_timestamp) return null;
    const type = kindOf(null, n.product_type, n.__typename || (n.is_video ? 'GraphVideo' : ''));
    const cap = n.edge_media_to_caption && n.edge_media_to_caption.edges && n.edge_media_to_caption.edges[0];
    return {
      id: n.shortcode, platform: 'instagram', type,
      url: `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${n.shortcode}/`,
      text: SM.clip(cap && cap.node && cap.node.text),
      ts: n.taken_at_timestamp * 1000, q: 'exact',
      reactions: num((n.edge_liked_by || {}).count) ?? num((n.edge_media_preview_like || {}).count),
      comments: num((n.edge_media_to_comment || {}).count),
      views: n.is_video ? num(n.video_view_count) : null,
      pinned: (Array.isArray(n.pinned_for_users) && n.pinned_for_users.length > 0) || undefined
    };
  };

  SM.collectors.instagram = {
    match: () => /(^|\.)instagram\.com$/.test(location.hostname),
    delay: 1200,
    idleLimit: 10,
    scrolled: 0,
    reset() { apiDiag = { pages: 0 }; },
    async init() {
      const segs = location.pathname.split('/').filter(Boolean);
      if (!segs.length || RESERVED.test(segs[0])) return { error: 'Open an Instagram profile page, then scan.' };
      if (segs[1] && !/^reels$/i.test(segs[1])) return { error: 'Open the profile\'s main Posts grid (not Tagged), then scan.' };
      const info = { handle: segs[0] };
      const desc = (document.querySelector('meta[property="og:description"], meta[name="description"]') || {}).content || '';
      const head = desc + ' ' + SM.spaced(document.querySelector('header'));
      const f = head.match(/(\d[\d.,]*[KMB]?)\s+followers/i);
      if (f) info.followers = SM.parseCount(f[1]);
      const p = head.match(/(\d[\d.,]*[KMB]?)\s+posts/i);
      if (p) info.totalPosts = SM.parseCount(p[1]);
      return info;
    },
    // Reads the profile's posts the way Instagram's web app does. Returns { done:true } when it
    // covered the window (or reached the last post); otherwise the grid scroll takes over.
    async fetchAll(ctx, { waitVisible }) {
      const handle = ctx.info.handle.toLowerCase();
      let user;
      try {
        const prof = await getJson(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(ctx.info.handle)}`);
        user = prof && prof.data && prof.data.user;
        if (!user || !user.id) throw new Error('profile not found');
      } catch (e) { apiDiag.error = 'profile: ' + e.message; return { done: false, error: apiDiag.error }; }
      if (user.edge_followed_by && num(user.edge_followed_by.count) != null) ctx.info.followers = user.edge_followed_by.count;
      const tl = user.edge_owner_to_timeline_media || {};
      if (num(tl.count) != null) ctx.info.totalPosts = tl.count;
      if (user.is_private && !user.followed_by_viewer) { apiDiag.error = 'private account'; return { done: false, error: 'this account is private' }; }
      for (const e of tl.edges || []) { const p = fromNode(e.node); if (p) ctx.add(p); }
      ctx.tick();

      let maxId = '';
      for (let page = 0; page < 250; page++) {
        if (SM.stop) return { done: true, reason: 'stopped' };
        if (!(await waitVisible())) return { done: true, reason: 'hidden' };
        let data;
        try {
          data = await getJson(`/api/v1/feed/user/${user.id}/?count=12${maxId ? '&max_id=' + encodeURIComponent(maxId) : ''}`);
        } catch (e) {
          apiDiag.error = `feed page ${page + 1}: ${e.message}`;
          // the first 12 from the profile may already cover the window
          if (ctx.reached()) return { done: true, reason: 'cutoff' };
          return { done: false, error: apiDiag.error };
        }
        apiDiag.pages = page + 1;
        if (!data || data.status === 'fail' || !Array.isArray(data.items)) {
          apiDiag.error = (data && data.message) || 'unexpected reply';
          if (ctx.reached()) return { done: true, reason: 'cutoff' };
          return { done: false, error: apiDiag.error };
        }
        for (const it of data.items) { const p = fromItem(it, handle); if (p) ctx.add(p); }
        ctx.tick();
        if (ctx.reached()) return { done: true, reason: 'cutoff' };
        if (!data.more_available || !data.next_max_id) return { done: true, reason: 'end-of-feed' };
        maxId = data.next_max_id;
        // a person paging through a profile does not ask for the next page instantly
        await SM.sleep(SM.delayOverride != null ? SM.delayOverride : SM.jitter(1400, 1600));
      }
      return { done: true, reason: 'max-items' };
    },
    // Grid fallback: bring the last tile read into view and go past it.
    scroll() {
      const tiles = document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]');
      this.scrolled += Math.abs(SM.scrollPast(tiles[tiles.length - 1]));
    },
    diag() {
      return Object.assign({ tiles: document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').length, loginWall: SM.loginWall('instagram') }, { data: apiDiag });
    },
    collect(ctx) {
      const handle = ctx.info.handle.toLowerCase();
      for (const a of document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/^(?:https?:\/\/[^/]+)?\/(?:([^/]+)\/)?(p|reel)\/([A-Za-z0-9_-]+)/);
        if (!m) continue;
        if (m[1] && m[1].toLowerCase() !== handle) continue;
        const code = m[3];
        const ts = SM.igShortcodeToTs(code, ctx.now);
        const labels = Array.from(a.querySelectorAll('svg[aria-label]')).map((s) => s.getAttribute('aria-label')).join(' | ');
        let type = m[2] === 'reel' ? 'reel' : 'image';
        if (/carousel/i.test(labels)) type = 'carousel';
        else if (/clip|reel/i.test(labels)) type = 'reel';
        else if (/video/i.test(labels)) type = 'video';
        const img = a.querySelector('img');
        ctx.add({
          id: code, platform: 'instagram', type,
          url: `https://www.instagram.com/${m[2]}/${code}/`,
          text: SM.clip(img ? img.getAttribute('alt') : ''),
          pinned: /pinned/i.test(labels) || undefined,
          ts, q: ts ? 'exact' : 'unknown'
        });
      }
    }
  };
})();
