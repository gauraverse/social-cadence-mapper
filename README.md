![Social Cadence Mapper dashboard](docs/dashboard.png)

<h1 align="center">Social Cadence Mapper</h1>

<p align="center">
  A posting-cadence audit for Facebook, Instagram, YouTube and LinkedIn: how often an
  account posts, in what format, and how it lands, mapped day by day over the window
  you choose.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.3.1-33E0FF" alt="version" />
  <img src="https://img.shields.io/badge/manifest-v3-555" alt="manifest v3" />
  <img src="https://img.shields.io/badge/license-MIT-2b7" alt="MIT license" />
  <img src="https://img.shields.io/badge/data-local--first-3a8" alt="local-first" />
</p>

---

## What it does

Paste the links of the accounts you want to audit, pick a window (30 to 365 days) and
press **Scan all accounts**. A scan window opens and reads each account the way your own
browser sees it: Instagram from the data the site loads for the profile, Facebook,
YouTube and LinkedIn by scrolling the page.

The dashboard then shows posts per day and per week, a stacked day-by-day chart across
platforms, the format mix, the busiest weekday, engagement per post and engagement rate,
plus a plain account of how complete each scan was. Everything exports to Excel, CSV, a
printable report and a chart image.

<p align="center">
  <img src="docs/chart.png" alt="Posts per day by platform, with the hover tooltip" width="760" />
</p>

## Features

| Feature | What you get |
|---|---|
| Any accounts | Starts empty. Add any Facebook Page, Instagram profile, YouTube channel or LinkedIn company page by link; paste several at once. |
| One-click scan | Scans every account in its own window, one page at a time, at an uneven human pace. |
| Posts per day | Per account and in total, over whole calendar days in the time zone you choose. |
| Stacked chart | Posts per day or per week, one colour per platform, hover for the numbers, switch platforms on and off. |
| Formats and timing | Format mix (reel, carousel, live video, document…), busiest weekday, a 90-day strip per account. |
| Engagement | Likes or reactions, comments, shares, views; engagement per post and as a share of followers. |
| Honest coverage | Every account says how its scan ended, what could not be read, and whether the counts are a lower bound. |
| Reposts and repeats | LinkedIn reposts are listed but not counted; same-day repeated Facebook posts are flagged, counted once if you choose. |
| Exports | Excel workbook, HTML report, chart PNG, and CSVs for posts per day, accounts and every post. |
| Resilient | Pauses when the scan window is hidden, skips pages that never answer, and survives the service worker sleeping. |

## Why I built it

> A posting-cadence audit meant opening four platforms and counting posts by hand,
> because public pages block automated readers and the platforms' own analytics only
> show accounts you manage. I wanted the count, the formats and the gaps for any
> account, in one place, with a file I could hand over at the end.

## Installation

### Option 1 - Download the latest release
Grab the ZIP from [Releases](../../releases/latest) and extract it.

### Option 2 - Clone the repo
```bash
git clone https://github.com/gauraverse/social-cadence-mapper.git
```

### Then load it into your browser
1. Open `chrome://extensions` (or `edge://extensions`)
2. Enable **Developer mode** (top-right)
3. Click **Load unpacked** and select the extension folder (the one containing `manifest.json`)
4. Log in to Facebook, Instagram, YouTube and LinkedIn in the same browser profile
5. Click the extension icon, then **Open dashboard**

<p align="center">
  <img src="docs/popup.png" alt="Popup" width="300" />
</p>

## Usage

| Action | How |
|---|---|
| Add accounts | Dashboard → paste links → **Add account** (several at once is fine) |
| Scan everything | Dashboard → **Scan all accounts**; keep the scan window in front until it closes |
| Scan one account | **Scan** on its row, or open the account and use **Scan this page** in the popup |
| Change the window or time zone | Dashboard settings; figures recalculate at once, and accounts scanned for a shorter window are marked **Scan again** |
| Count repeated Facebook posts once | Settings → **Repeated Facebook posts** → Count once |
| See the numbers behind the chart | Hover a bar, or open **Show the numbers as a table** |
| Export | Dashboard → **Export** |

## What it reads

| Platform | Where | Dates | Formats | Engagement |
|---|---|---|---|---|
| Instagram | The data the site loads for the profile, page by page; the profile grid if that is unavailable | Exact | image, carousel, reel, video | likes, comments, plays |
| Facebook | Page timeline, post by post | Exact (read from the closed shadow root Facebook keeps them in; "5 d" style dates made exact from Facebook's own tooltip) | live video, video, reel, photo, photo album, link, text | reactions, comments, shares |
| YouTube | Videos, Shorts and Live tabs | Exact, from the channel feed and each video's own page | video, short, live | views |
| LinkedIn | Company page Posts tab, read down and then back up | Exact, decoded from the post id | text, image, video, document, poll, article; reposts listed, not counted | reactions, comments, reposts |

## Exports

| File | Contents |
|---|---|
| Excel workbook (`.xlsx`) | Summary, Posts per day, Posts (every post, with whether it is counted and why not), Notes, About. Real dates, frozen headers, filters, clickable links. |
| Report (`.html`) | Chart, account table and per-day table on one page; print to PDF from the browser. |
| Chart (`.png`) | The chart as shown, at 2× resolution. |
| Posts per day (`.csv`) | One row per day, one column per platform, with totals. |
| Account summary (`.csv`) | One row per account with every figure. |
| Every post (`.csv`) | One row per post read. Text that a spreadsheet would run as a formula is kept as text. |

## How it works

A Manifest V3 extension in a few focused pieces:

- **`content/*.js`** — one collector per platform plus a shared scan loop (`common.js`) that
  scrolls in steps smaller than a screen, reads twice per step, pauses while the tab is
  hidden, and stops at the window, the end of the feed, or a time limit.
- **`background.js`** — the scan queue: opens the scan window, moves through the pages,
  and runs a `chrome.alarms` watchdog that skips a page which stops answering.
- **`lib/metrics.js`** — all counting: windows, posts per day, formats, engagement, and the
  tables every export is built from.
- **`lib/xlsx.js`** — a small dependency-free Excel writer.
- **`dashboard.*`, `popup.*`** — the interface; `lib/signature.js` fills the shared footer.

Covered by a Node test suite (`node tests/run.js`, 170 checks): parsers and date
decoders, each collector against real saved pages and synthetic ones, the scan queue, the
metrics, the dashboard and every export (the Excel file is opened with openpyxl).

## Privacy

**Local-first. No servers, no analytics, no third parties.** Everything runs in your
own browser and is stored in Chrome's own `storage`. The extension only reads pages on
the four sites below, as your logged-in browser already sees them, and sends nothing
anywhere.

| Permission | Why |
|---|---|
| `storage`, `unlimitedStorage` | Keep your account list, settings and scan results |
| `alarms` | The scan watchdog, which must survive the service worker sleeping |
| `tabs` + `scripting` | Open the scan window and run the reader in it |
| Host access to facebook.com, instagram.com, youtube.com, linkedin.com | Read the account pages you add |

## Compatibility

Chromium browsers (Chrome, Edge, Brave, Arc) on Manifest V3, English interface on each
site. These sites change their markup often; when a scan returns nothing on a page that
clearly has posts, the account's **Scan diagnostics** block and a saved copy of the page
are what is needed to fix the collector in `content/<platform>.js`.

Automated reading is against the terms of Facebook, Instagram and LinkedIn. Use it
sparingly, on accounts you manage or are authorised to audit.

## Changelog

### v1.3.1
- **Signed exports**, matching the Google Maps Review Scraper: every Excel sheet ends with a linked "Made with ♥ by Gaurav · tools.gauraverse.com" line and the workbook names Gaurav as author; the HTML report carries the extension footer; the chart (and its PNG) is signed bottom-left. CSV files stay plain data so they open cleanly in any tool.

### v1.3.0
- **Instagram from the site's own data** — exact times, likes, comments and plays for
  every post, read page by page at a human pace; the grid is the fallback.
- **Excel workbook export** with Summary, Posts per day, Posts, Notes and About sheets.
- **Dashboard redesign** — summary tiles, hover tooltips and a table view for the chart,
  collapsible account cards, a post filter, grouped exports, clearer notes.
- **Session Warmer footer** on the popup and dashboard, with a lifetime post counter.
- **Robust scanning** — own scan window, pause while hidden, watchdog for pages that
  never answer, login-wall detection, fix for feeds that end inside the window.
- Facebook: stable post format, exact dates for "5 d" labels, probable repeats flagged.
- CSV: plain-language headers, local time column, formula-injection guard.

### v1.2.1
- LinkedIn no longer loses posts while scrolling; reposts listed, not counted.
- YouTube videos and Shorts dated from each video's own page.

### v1.2.0
- Generic account list (no built-in links), per-account status, time zones, weekly view.

### v1.1.0
- Facebook collector rebuilt from a real page; per-day stacked chart; PNG, CSV and HTML exports.

### v1.0.0
- First release.

## License

[MIT](LICENSE) (c) 2026 Gaurav

---

<p align="center">
  Made with &#9829; by <a href="https://tools.gauraverse.com">Gaurav</a> -
  part of <a href="https://tools.gauraverse.com">tools.gauraverse.com</a>
</p>
