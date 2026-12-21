# Astra Launcher website

The site runs on Render as a static site. The publish directory is `website`. The HTML files are committed, so publishing needs no dependency installation or build step. The repository also includes `render.yaml` for Render Blueprints.

## Editing the site

- Edit the English, Ukrainian and German text in `tools/site/content.mjs`. Edit shared markup, release version and download URL in `tools/site/generate.mjs`.
- From the repository root run `node tools/site/generate.mjs` after changing the templates or translations. Commit the generated HTML, robots.txt and sitemap.xml with the source changes.
- Preview from the repository root with `python -m http.server 8080 --directory website --bind 127.0.0.1` and open [localhost](http://127.0.0.1:8080/). Use HTTP so that root-relative navigation and ES modules work.
- English uses `/`, `/Features`, `/Start` and `/FAQ`. Ukrainian and German use `/uk/` and `/de/` prefixes. Each URL maps to its own directory with an index.html file. The language selector links to the equivalent page.
- `website/world.js` builds the three voxel scenes. `website/island.js` renders them in WebGL 2. The static image in `assets/grove.webp` is used if WebGL is unavailable. Reduced-motion users start with rotation paused.
- Keep the Google verification file, font license and `assets/astra.png` in the published directory. The current installer asset is named `PCatLauncher-Setup.exe` for compatibility. If this changes, update the download URL when publishing the release.
