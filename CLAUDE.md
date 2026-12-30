# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Leo Hsu's academic homepage, deployed to https://LeoHsuProgrammingLab.github.io. It is a fork of the [al-folio](https://github.com/alshedivat/al-folio) Jekyll theme. `README.md` and `CONTRIBUTING.md` come from upstream and describe the theme, not this site. They are still the reference for theme features such as bibtex fields, layouts and collections. Most of the custom code is the travel map and the press page under `/beyond/`.

## Commands

There is no test suite or linter. The check is a clean build, which is also what CI runs.

```bash
bundle install                                   # gems go into vendor/bundle (see .bundle/config)
bundle exec jekyll serve --lsi --livereload      # http://localhost:4000
bundle exec jekyll serve --drafts --unpublished  # also render _drafts/ and `published: false` pages
bundle exec jekyll build --lsi                   # build into _site/ only
docker compose up                                # alternative: prebuilt image on http://localhost:8080
```

- Ruby 3.3 and Bundler live in the conda env `jekyll`, so run `conda activate jekyll` first. In a non-interactive shell, put the env first on PATH instead: `PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" bundle exec jekyll build`. Without that, `bundle` resolves to macOS's `/usr/bin/bundle` (Ruby 2.6) and fails with "Could not find 'bundler' (2.5.22)". CI uses the newest Ruby 3.3.x.
- The first build into an empty `_site/` takes about 30 seconds, because jekyll-imagemagick converts every image under `assets/img/` to WebP. Later builds take about 1 second: the plugin converts an image again only when its WebP in `_site/` is missing or older than the image. So a photo copied with its old timestamp kept (for example with `cp -p`) keeps its old WebP; delete that WebP from `_site/` to force a new one. The repeated "Filtering out legacy 'harmony' option" lines are harmless. When building with `--destination <dir>`, create `<dir>` first, or jekyll-imagemagick crashes in `mkdir`.
- `jekyll serve` does not reload `_config.yml`, so restart it after editing that file. The Docker entry point restarts on its own.
- `_config_local.yml` is an optional override (`--config _config.yml,_config_local.yml`). Its `exclude:` replaces the base list instead of merging with it, which is why it repeats the base entries.
- ImageMagick is installed in the `jekyll` env and builds the responsive WebP variants. The plugin calls the legacy `convert` command, which the env provides as a link to `magick`. If ImageMagick is not on PATH, the build still succeeds but makes no WebP, and pages fall back to the original JPEGs.
- Two images in the same folder with the same base name (for example `X.jpg` and `X.png`) produce the same `X-<width>.webp`. One silently overwrites the other, and the only sign is a "Conflict: … shared by multiple files" warning.

## Preview every change on the local server

After you change anything the site is built from, show the result on the local server and give the user a link to click. Do this before the final reply of the task, even for a one-line change. The user checks every change in the browser before it goes live.

1. Check whether a server is already running: `curl -s -o /dev/null -w '%{http_code}' http://localhost:4000/`. `200` means it is running. The user may have started it in their own terminal, so reuse it instead of starting a second one.
2. If nothing answers, start the server in the background. It keeps running between turns.
   ```bash
   PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" bundle exec jekyll serve --lsi --livereload
   ```
   Add `--unpublished` for a `published: false` page such as the press page, and `--drafts` for a post in `_drafts/`.
3. Restart the server after a change to `_config.yml`, because `jekyll serve` does not reload that file. Also restart it when it is missing a flag from step 2 that the page needs. Restart only a server you started; if the user started it, ask them to restart it.
4. Wait for the build to finish. It takes about 1 second, or about 30 seconds when `_site/` is empty. Each build ends with a `...done in N seconds.` line in the server log. Then fetch the page with `curl -s <link>` and confirm that it contains the change.
5. End the reply with the full link to the page that changed, for example `http://localhost:4000/beyond/`, not only the home page. If the build failed, show the error instead of a link.

Which page to link:

| Changed | Link |
|---|---|
| `_pages/about.md`, `_data/about.yml`, `_news/`, a `selected={true}` paper | http://localhost:4000/ |
| `_bibliography/papers.bib` | http://localhost:4000/publications/ |
| Travel map, national parks, gallery photos | http://localhost:4000/beyond/ |
| `_data/press.yml`, `_pages/press.md` | http://localhost:4000/beyond/press/ (needs `--unpublished`) |
| Another page in `_pages/` | `http://localhost:4000` followed by its `permalink:` |
| Styles, layouts, `_config.yml` | The page where the change is easiest to see |

When the user edits files themselves, the running server rebuilds the site on its own, and `--livereload` refreshes any open browser tab. If the user says they changed something, check that the server is running and give the link in the same way.

- Files the site is not built from (`CLAUDE.md`, `.claude/`, `bin/`, `.github/`) need no preview. Say so in one line instead.
- While the server runs, it rebuilds `_site/` after every change. Do not run `jekyll build` into `_site/` at the same time, because both write to the same folder.
- A server that Claude started stops when the Claude Code session ends.

## Deployment

A push to `master` runs `.github/workflows/deploy.yml`. It uses Ruby `'3.3'` (the newest 3.3.x; `ubuntu-latest` runners only offer the newest patch of each Ruby series, so an exact version like `3.2.2` fails in "Setup Ruby"), installs ImageMagick, runs `JEKYLL_ENV=production bundle exec jekyll build --lsi` and `purgecss -c purgecss.config.js`, and publishes `_site/` to the `gh-pages` branch. Pull requests build but do not deploy. The other workflows (`deploy-image`, `deploy-docker-tag`, `docker-slim`) publish upstream's Docker image and have nothing to do with the site.

**The deploy fails when the build makes no WebP images.** Without ImageMagick, jekyll-imagemagick makes no WebP files and the build still succeeds. The live site ran that way until December 2026: theme images such as the profile photo point small screens at `-480.webp`, `-800.webp` and `-1400.webp` files, and those were missing. The "Install ImageMagick" step and the WebP check after the build keep that from happening again.

**PurgeCSS runs only in CI.** It deletes CSS classes that do not appear in the built HTML and JS. A class that exists only at runtime, such as one Leaflet creates or one `travel_map.js` assembles from strings, must be added to `safelist` in `purgecss.config.js`. Otherwise it works locally and is missing in production.

## Where content lives

| What | Where |
|---|---|
| Home page (`/`) | `_pages/about.md`: bio text, with front-matter flags that switch homepage sections on and off. Education cards come from `_data/about.yml` through `_includes/about/education.html`. |
| News | `_news/announcement_N.md` (`inline: true` for one-liners) |
| Publications | `_bibliography/papers.bib`. `selected={true}` puts a paper on the homepage. `preview={file}` loads from `assets/img/publication_preview/`. The other custom fields are listed in `filtered_bibtex_keywords` in `_config.yml`. |
| Social links, CV link | `_config.yml` (`*_username`, `scholar_userid`, `cv_url`, …) |
| Navigation | Pages in `_pages/` with `nav: true` and `nav_order`. The blog's position is `blog_nav_order` in `_config.yml`. A subpage sets `nav_parent` to highlight its parent tab. |
| Blog | Drafts are `_drafts/<slug>.md`, published posts `_posts/YYYY-MM-DD-<slug>.md`, and each post's images `assets/img/blog/<slug>/`. The local editor `bin/blog-editor/` (double-click `start.command`, or `python3 bin/blog-editor/server.py --open`) edits them at http://localhost:4001/editor/ with a live preview from the Jekyll server, which it starts with `--drafts` when port 4000 is free. A post goes live only after Publish and a push. Its user guide is `bin/blog-editor/README.md`. The blog is out of the nav bar until `blog_nav_title` is set in `_config.yml`. `_drafts/0000-00-00-template.md` shows the Markdown features; `_al_folio_examples/` holds upstream's demo posts for reference and is not built. |

## Travel map (`/beyond/`, `_pages/beyond_research.md`)

Data flows in one direction:

1. **Data:** `_data/travel.yml` holds the map settings, visited states, countries and cities abroad, and photo captions. `_data/national_parks.yml` lists all 64 parks (set `visited: true` for a visited one), including the two in US territories, American Samoa and the Virgin Islands. `_data/us_states.yml` maps postal codes to state names. `_data/state_symbols.yml` lists each visited state's official bird, flower, tree and mammals; a symbol with a `photo:` (a file name from that state's folder or its city folders) puts that photo first in the state's photos, labelled with the symbol.
2. **Liquid:** `_includes/us_visited_states_map.html` turns that data into JSON inside `<script id="travel-map-data">`. Photos are found at build time from `site.static_files` by `_includes/travel_photos_json.html`.
3. **JS:** `assets/js/travel_map.js` reads the JSON and draws everything with Leaflet on Esri tiles. Leaflet loads from jsDelivr, with its version and SRI hashes under `leaflet:` in `_config.yml`; update both together. Colors come from CSS custom properties in `_sass/_travel_map.scss`.

Photo folders follow from the names in `travel.yml`, with spaces written as hyphens. Only files directly inside the folder count, not files in subfolders:

- US state: `assets/img/gallery/United-States/<State-Name>/`, with the name from `us_states.yml` (for example `Illinois`).
- City in a US state: list it under the state's `cities:` in `travel.yml`. Its photos go in `United-States/<State-Name>/<City>/` (for example `Texas/San-Antonio/`). They show with the state's photos, each with a button that names the city; clicking it moves the map to the city (`focusCity` in `travel_map.js`). Photos directly in the state folder show without a city name. The city's dot (`buildUsCities()`) ignores the mouse, so hover and tap reach the state's photos. The dots appear only with the Cities button (`map.show_cities`, off by default). `layoutCityLabels()` hides a name that would cover another one, and the city listed first in `travel.yml` keeps its name.
- Country with a `shape:` or `counties:`: `assets/img/gallery/<Country>/`
- Taiwan county: `assets/img/gallery/Taiwan/<County>/` (for example `Taiwan/Changhua-County/`). Taiwan has `counties:` (the 20 visited ones; Kinmen and Lienchiang are not) instead of a `shape:`, so each county is drawn and hovered like a US state, and Taiwan gets its own view button. A Taiwan city whose `region:` is a county name also shows its photos with that county's, with a city button. County names show only when they fit (`layoutCountyLabels()` in `travel_map.js`); the county listed first in `travel.yml` keeps its name.
- City: `assets/img/gallery/<Country>/<City>/`, or `<Country>/<Region>/<City>/` when the city has a `region:`. A city with the same name as its country uses the country folder.

Some comments in `travel.yml`, `us_states.yml` and the include's header still describe the old layout: state-code folders like `gallery/XX/` and `_includes/travel_gallery.html`, which no longer exists. The Liquid in `us_visited_states_map.html` is what actually decides the paths.

`assets/json/visited-countries.geojson` is generated. After adding or removing a `shape:` or a county under `abroad`, run `python3 bin/build_country_shapes.py`. The script downloads Natural Earth outlines for each `shape`, which must match a Natural Earth country name. For Taiwan's counties it downloads `taiwan-atlas` (pinned version, built from Ministry of the Interior open data); each county name must match its English name there, for example `Changhua County`. When a name does not match, the script lists close matches. Each county also gets a point for its name and its area. US outlines are the static `assets/json/us-states.geojson`. The include adds a content hash to both outline URLs, so browsers fetch a changed file at once.

To add photos or places, use the `add-travel-photos` skill (`.claude/skills/add-travel-photos/`). Its `scripts/gallery_check.rb` lists every place's folder and photo count and flags photos that won't show; add `--site _site` after a build to compare against the built page. The hover and pinned preview shows the first `map.hover_photo_limit` photos per place (9), sorted by file name; `travel_map.js` reads it into `SPREAD_MAX`. Every photo of a place is in the "See all N photos" gallery, so a place can hold any number of photos.

Hover-card thumbnails point at `<photo>-480.webp`, which jekyll-imagemagick generates during the build. Its `-auto-orient` flag keeps portrait phone photos from appearing sideways. When the WebP is missing, `travel_map.js` falls back to the original image.

Hovering a place shows its photos without taking clicks, so nothing on that view can be clicked. Clicking the place pins the photos. The pinned view has a Close button and a "See all N photos" button that opens the gallery (`openGallery` in `travel_map.js`): every photo of the place, with its caption from `photo_captions` under it, using the 480/800/1400 WebP files. Captions and the gallery title use Cormorant Garamond Italic, which the include loads from Google Fonts.

The theme gives every `span`, `p`, `div`, `li`, `em` and `strong` the page text color (`_sass/_base.scss`), which is black in light mode. Any of these inside the dark photo overlays needs its own color or `color: inherit`.

## Gallery photos

`bin/resize_gallery_photos.sh` limits photos in `assets/img/gallery/` to 2000px on the long side and 1.5 MB, and applies EXIF rotation to the pixels. It uses ImageMagick, or macOS `sips` when ImageMagick is missing. Originals are copied to `.photo-originals/`, which git ignores. `--check` reports what would change without touching files. `--install-hook` installs it as the git pre-commit hook, which runs it with `--staged` and re-stages any resized files. The hook lives in `.git/hooks/` and is not versioned. `.pre-commit-config.yaml` comes from upstream, and running `pre-commit install` would replace this hook.

## Press page (`/beyond/press/`)

Entries live in `_data/press.yml` and are rendered by `_pages/press.md`. The page is `published: false`, so it is hidden on the live site; preview it with `--unpublished`. The "In the News" link on `/beyond/` appears only once the page is published.

## Cache busting and styles

`_plugins/cache-bust.rb` provides two filters. `bust_file_cache` hashes a single asset. `bust_css_cache` hashes everything in `_sass/` plus `assets/css/main.scss`, because `main.css` does not exist yet when the filter runs. Add `| bust_file_cache` to any new script or stylesheet tag so browsers don't serve a stale copy. A new Sass partial must be added to the `@import` list in `assets/css/main.scss`.
