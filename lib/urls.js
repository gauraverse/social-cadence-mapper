// Turns an account link into a normalised account (platform, handle, key) and the
// page(s) that need scanning. Used by the dashboard, the background queue and the pages.
(() => {
  const IG_RESERVED = /^(p|reel|reels|explore|accounts|direct|stories|tv|about|developer|legal|challenge)$/i;
  const FB_RESERVED = /^(watch|groups|marketplace|login|reel|stories|events|gaming|photo|photo\.php|share|sharer|hashtag|search|messages|notifications|settings)$/i;
  const fail = (error) => ({ ok: false, error });

  const parse = (raw) => {
    let text = String(raw || '').trim();
    if (!text) return fail('Empty link.');
    if (!/^https?:\/\//i.test(text)) text = 'https://' + text.replace(/^\/+/, '');
    let u;
    try { u = new URL(text); } catch (e) { return fail('Not a link.'); }
    const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, '');
    const segs = u.pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch (e) { return s; } });
    const done = (platform, handle, url, jobs) => ({ ok: true, platform, handle, key: `${platform}:${handle}`.toLowerCase(), url, jobs: jobs || [url] });

    if (host === 'youtube.com') {
      let base = null;
      if (segs[0] && segs[0].startsWith('@')) base = segs[0];
      else if (/^(channel|c|user)$/.test(segs[0] || '') && segs[1]) base = `${segs[0]}/${segs[1]}`;
      if (!base) return fail('Use the channel link, for example youtube.com/@name.');
      const root = `https://www.youtube.com/${base}`;
      return done('youtube', base, root, ['videos', 'shorts', 'streams'].map((t) => `${root}/${t}`));
    }
    if (host === 'instagram.com') {
      if (!segs[0] || IG_RESERVED.test(segs[0])) return fail('Use the profile link, for example instagram.com/name.');
      return done('instagram', segs[0], `https://www.instagram.com/${segs[0]}/`);
    }
    if (host === 'linkedin.com') {
      if (/^(company|school|showcase)$/.test(segs[0] || '') && segs[1]) {
        const asMember = u.searchParams.get('viewAsMember') === 'true' ? '&viewAsMember=true' : '';
        return done('linkedin', segs[1], `https://www.linkedin.com/${segs[0]}/${segs[1]}/`, [`https://www.linkedin.com/${segs[0]}/${segs[1]}/posts/?feedView=all${asMember}`]);
      }
      if (segs[0] === 'in' && segs[1]) return done('linkedin', segs[1], `https://www.linkedin.com/in/${segs[1]}/`, [`https://www.linkedin.com/in/${segs[1]}/recent-activity/all/`]);
      return fail('Use the company page link, for example linkedin.com/company/name.');
    }
    if (host === 'facebook.com' || host === 'fb.com') {
      if (segs[0] === 'profile.php') {
        const id = u.searchParams.get('id');
        return id ? done('facebook', id, `https://www.facebook.com/profile.php?id=${id}`) : fail('This Facebook link has no page id.');
      }
      if (segs[0] === 'people' && segs[2]) return done('facebook', segs[2], `https://www.facebook.com/people/${encodeURIComponent(segs[1])}/${segs[2]}/`);
      if (!segs[0] || FB_RESERVED.test(segs[0])) return fail('Use the Page link, for example facebook.com/name.');
      return done('facebook', segs[0], `https://www.facebook.com/${segs[0]}/`);
    }
    return fail('Only Facebook, Instagram, YouTube and LinkedIn links are supported.');
  };

  globalThis.SMUrls = { parse };
})();
