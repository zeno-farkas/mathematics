# Mathematics: From the Basics to the Olympiad

A mathematics curriculum of lessons that build on each other, in seven levels (from the foundations up to IMO level) and eight strands.

- **Opening it:** open `index.html` directly in a browser (it also works offline), or use a local server: `python3 -m http.server` → http://localhost:8000
- **Technology:** plain HTML + JavaScript, with no build step. Formulas: [KaTeX](https://katex.org) (bundled locally, `vendor/katex`). Interactive vector geometry: [JSXGraph](https://jsxgraph.org) (bundled locally, `vendor/jsxgraph`); static figures: inline SVG. Desktop and mobile layouts, light/dark mode, and progress saved in the browser.
- **Transferring progress between devices** (top bar, phone–laptop icon): a QR code (laptop to phone), a progress link you can copy or send (phone to laptop), and loading by pasting. There is no server: the progress travels in the `#progress=…` part of the link (this part never reaches the web host), and importing merges it with the existing progress. The QR code appears only when the site is served from a web address (http/https). Code: `assets/js/sync.js`; QR: `vendor/qrcode-generator`.

## Structure

| Location | Contents |
|---|---|
| `index.html` | home page: levels, strands, lesson list, progress |
| `about.html` | about page: authors, license |
| `curriculum/curriculum.js` | the curriculum: levels, strands, and lessons with their prerequisites (the order is a valid learning order) |
| `lessons/<level>/<id>.html` | the lessons |
| `lessons/_template/template.html` | formatting template with every building block |
| `assets/js/app.js` | page engine: navigation, boxes, answer checking, KaTeX, JSXGraph |
| `assets/js/sync.js` | progress transfer (QR code / link / code), loaded on demand |
| `assets/css/main.css` | styles (responsive, dark mode) |
| `assets/js/tags.js` | explanations of the problem tags (bubble) |
| `assets/icons/` | the logo as a favicon (`favicon.svg`, `favicon.ico`, `apple-touch-icon.png`) |
| `docs/AUTHORING.md` | authoring guide: the rules for writing lessons |
| `docs/CURRICULUM.md` | the design principles of the curriculum |
| `tools/validate.mjs` | static checks (structure, prerequisite order, KaTeX, problems, links) |
| `tools/shot.mjs` | browser check with headless Chrome + screenshots |

## Checking

```bash
node tools/validate.mjs
node tools/shot.mjs lessons/_template/template.html --full
```

## Licenses

The curriculum and our own code are in the public domain ([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.en)); details: `about.html`. The exceptions are the bundled third-party libraries and the statements of competition problems.

KaTeX: MIT, its fonts: SIL OFL 1.1. JSXGraph: LGPL / MIT. qrcode-generator (Kazuhiko Arase): MIT (see `vendor/*/LICENSE*`).
