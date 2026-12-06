// Footer shared by the popup and the dashboard (same layout as Claude Session Warmer):
// "Made with ♥ by Gaurav", then ⚡ <posts mapped> TOTAL POSTS | V<version> • LOCAL & PRIVATE.
(() => {
  // The same signature the Google Maps Review Scraper puts on its exports.
  globalThis.SM_SIGNATURE = {
    site: 'https://tools.gauraverse.com/',
    author: 'Gaurav · tools.gauraverse.com',
    line: 'Made with ♥ by Gaurav  ·  tools.gauraverse.com — Quiet utilities for loud problems',
    short: 'Made with ♥ by Gaurav · tools.gauraverse.com'
  };
  const fill = (n) => {
    const el = document.getElementById('total-posts');
    if (!el) return;
    const v = Number(n) || 0;
    el.textContent = v >= 100000 ? (v / 1000).toFixed(v >= 1e6 ? 0 : 1) + 'K' : v.toLocaleString();
  };
  const init = async () => {
    const tag = document.getElementById('version-tag');
    try { if (tag) tag.textContent = 'V' + chrome.runtime.getManifest().version; } catch (e) {}
    try {
      const d = await chrome.storage.local.get(['sm_lifetime', 'sm_accounts']);
      let life = d.sm_lifetime;
      if (!life) {
        // first run of 1.3: start from what is already stored, so the count is never lower than before
        const n = Object.values(d.sm_accounts || {}).reduce((t, a) => t + Object.keys(a.posts || {}).length, 0);
        life = { posts: n };
        await chrome.storage.local.set({ sm_lifetime: life });
      }
      fill(life.posts);
      chrome.storage.onChanged.addListener((c) => { if (c.sm_lifetime && c.sm_lifetime.newValue) fill(c.sm_lifetime.newValue.posts); });
    } catch (e) {}
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
