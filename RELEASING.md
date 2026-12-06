# Releasing Social Cadence Mapper

Short checklist for publishing a new version. The full illustrated walkthrough is in the
"Publishing Social Cadence Mapper on GitHub" guide.

## Repository layout

```
manifest.json, background.js, popup.*, dashboard.*, ui.css   extension
content/  lib/  icons/                                         extension
README.md  LICENSE                                             shipped in the release zip too
RELEASING.md  .gitignore  docs/  tests/                        repo only, never in the zip
```

Never put `node_modules` or any name starting with `_` inside the extension folder:
Chrome refuses to load it. Test dependencies live outside (see Tests).

## Each release

1. **Bump the version** in `manifest.json` (for example `1.3.0` → `1.3.1`) and the
   version badge at the top of `README.md`. Add a `### v1.3.1` entry under Changelog.
2. **Run the tests** (below). All must pass.
3. **Build the zip.** It holds one folder, `social-cadence-mapper/`, with the extension
   files plus `README.md` and `LICENSE`; no `tests/`, `docs/`, `RELEASING.md` or
   `.gitignore`. Name it `social-cadence-mapper-v1.3.1.zip`.
4. **Commit** with the message `v1.3.1` and push to `main`.
5. **Draft a release** on GitHub: Releases → Draft a new release → tag `v1.3.1`
   (create it on `main`) → title `v1.3.1` → paste the changelog entry → attach the zip →
   tick *Set as the latest release* → Publish.
6. **Check**: the README's "Releases" link opens the new release and the zip downloads,
   extracts and loads with *Load unpacked*.

With the GitHub CLI, steps 4 and 5 are:

```bash
git add -A && git commit -m "v1.3.1" && git push
gh release create v1.3.1 social-cadence-mapper-v1.3.1.zip --title "v1.3.1" --notes-file notes.md --latest
```

## Tests

```bash
# once: install jsdom next to (not inside) the repo folder
npm install --prefix ../scm-test-deps jsdom@24
# every time
node tests/run.js
```

`tests/run.js` finds `../scm-test-deps/node_modules` by itself; set `SCM_DEPS` to use a
different folder. The Excel check also needs Python with `openpyxl`
(`pip install openpyxl`). The Facebook and Instagram fixtures in `tests/fixtures` are real
saved pages with names, captions and links replaced.
