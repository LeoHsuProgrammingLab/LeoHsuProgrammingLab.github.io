---
name: add-travel-photos
description: Add trip photos to the travel map on this site's /beyond/ page, including a new US state, city or country when the place isn't on the map yet. Use whenever the user wants to add, replace or move travel photos, says they visited somewhere new, wants a national park marked as visited, or asks why a photo on the travel map is missing, sideways or not showing, even if they never mention the gallery folder or _data/travel.yml.
argument-hint: <folder or files of photos> <place, e.g. "Chicago" or "Kyoto, Japan">
---

# Add travel photos

The travel map reads photos straight from folders under `assets/img/gallery/`. Nothing lists the files themselves. A photo appears only when four things agree: the folder name, the place entry in `_data/travel.yml`, a file type the template accepts, and the build. When any of them is off, the photo silently doesn't show. This procedure makes them agree and then proves it with a build.

Paths below are relative to the repo root. Ruby, Bundler and ImageMagick live in the conda env `jekyll`, so prefix commands that need them with:

```bash
PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH"
```

`scripts/gallery_check.rb` (next to this file) prints every place's folder and photo count, and flags anything that will not show. Run it with any Ruby: `ruby .claude/skills/add-travel-photos/scripts/gallery_check.rb`.

## 1. Pin down the photos and the place

You need two things: where the photos are (a folder or files, often in `~/Downloads` or exported from Photos) and which place they belong to. Ask if either is unclear.

- **A US city's photos go one folder down from its state:** `United-States/Texas/San-Antonio/`, named like the city in `travel.yml` with spaces as hyphens. They show with the state's photos, each with a button that names the city and moves the map to it. If the city is not under the state's `cities:` in `travel.yml` yet, add it (`name`, `lat`, `lng`, 4 decimals) and tell the user which coordinates you used. A photo whose city is unknown goes directly in the state folder and shows without a city name. The checker lists each city under its state.
- One batch can cover several places, for example a road trip through two states. Split the photos per place and ask the user if you can't tell which photo belongs where.

## 2. Find the folder, and add the place if it's new

Run the checker and find the place in its table. When the place is listed, its FOLDER column is where the photos go; continue to step 3. When it isn't, add it to `_data/travel.yml` first, then rerun the checker to get the folder.

- **US state:** append `- code: XX` (two-letter postal code) under `visited_states`, with an optional `note:`. The folder will be `United-States/<State-Name>/`, using the name from `_data/us_states.yml` with spaces turned into hyphens. Alaska and Hawaii fall outside the USA view's lower-48 framing; mention that to the user.
- **City abroad:** add it under its country's `cities:` with `name`, `lat` and `lng` (4 decimals, city centre). Add a `region:` only when the city should sit under a state or province, which adds a folder level (`Taiwan/Changhua-County/Changhua/`). Tell the user which coordinates you used so they can check them.
- **New country:** add an `abroad:` entry with its `cities:`. A `shape:` lights up the whole country. Use one only for a country the user really knows. Taiwan, home, goes one step further and is drawn by county (see below). Countries passed through by city, like Japan and Brazil, get city pins only. When unsure, ask. With a shape:
  - `shape` must be the Natural Earth country name.
  - Run `python3 bin/build_country_shapes.py`. It downloads outlines from jsDelivr and rewrites `assets/json/visited-countries.geojson`, which is committed along with the photos. If the name doesn't match, the script lists close matches.
  - Photos for a shaped country can also go straight into `<Country>/`.
- **Taiwan** is drawn by county: it has `counties:` (only the visited ones) instead of a `shape:`. To add a county, add it there and run `python3 bin/build_country_shapes.py`. A photo from anywhere in a county goes in `Taiwan/<County>/`, for example `Taiwan/Hualien-County/`, and shows when that county is hovered. A city in Taiwan needs `region:` set to its county name, so its photos also show with the county's. The checker lists every county and its folder.
- **A city with the same name as its country** (Hong Kong) uses the country folder.

If the checker warns that a new city is outside `map.world_bounds`, widen those bounds in `travel.yml` just enough to include it. Otherwise the default World view crops it out.

If the trip included a US national park, set `visited: true` on it in `_data/national_parks.yml`.

For a new US state, also add its official symbols to `_data/state_symbols.yml`: bird, flower, tree and mammals, with the names and wording from Wikipedia's lists of US state birds, flowers, trees and mammals. When a photo shows one of the state's symbols, set that symbol's `photo:` to the file name: the photo then comes first, labelled with the symbol. Only mark a photo the user confirms, or one that clearly shows the symbol, and tell the user which ones you marked.

## 3. Copy the photos in

Copy the photos rather than moving them: the user's originals stay where they were.

- **Only `.jpg`, `.jpeg` and `.png` show up.** iPhone photos are often `.HEIC`, so convert them on the way in: `magick IMG_1234.HEIC -quality 90 <folder>/IMG_1234.jpg`, with the env's PATH prefix. Note that `.Jpg` or other mixed-case extensions are not matched either.
- Put files directly in the folder. Photos in a subfolder are ignored unless that subfolder is itself a place.
- **Never overwrite a file that already exists.** Phone names like `IMG_0123.JPG` repeat across trips, so rename the new file instead, for example with a short place prefix.
- **Never give two photos in one folder the same name with different extensions** (`A.jpg` and `A.png`). Both produce `A-480.webp`, and one silently replaces the other.
- **Add every photo the user gives you; never delete photos to make the preview shorter.** The hover and pinned preview shows the first `map.hover_photo_limit` photos (9) by file name, and "See all N photos" shows every photo. If the user wants different photos in the preview, change their order by file name, after asking.
- Delete the folder's `.gitkeep` placeholder once it holds photos.

## 4. Shrink them

```bash
PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" bin/resize_gallery_photos.sh
```

This caps each photo at 2000px on the long side and 1.5 MB, bakes in rotation, and strips metadata, including GPS. It only touches photos that are too big, and keeps untouched copies in `.photo-originals/`. The pre-commit hook would run it on commit anyway, but running it now means the build in step 7 reflects the final files.

## 5. Look at them

Sideways photos have shipped before. Make a contact sheet in the session scratchpad (or `$TMPDIR`) and look at it with the Read tool:

```bash
PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" magick montage -auto-orient <new photos> \
  -thumbnail 200x200 -geometry +4+4 -tile 5x -background '#222' <scratch>/contact.jpg
```

`-auto-orient` matches what the site does, so the sheet shows the photos the way visitors will see them. Fix a sideways or upside-down photo in place with `magick mogrify -auto-orient -rotate 90 <file>`, using `180` or `270` as needed, and check again. While looking, also flag anything the user may not want on a public site, such as a screenshot, a near-duplicate or someone else's face up close, and ask the user rather than deciding.

## 6. Check for GPS data

The resize step strips metadata only from photos it shrank, so a small photo can still carry its GPS location:

```bash
PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" magick identify -format '%f %[EXIF:GPSLatitude]\n' <new photos>
```

Strip any that print coordinates with `magick mogrify -auto-orient -strip <file>`. The site is public, and the map already says where each photo is from. Mention it in the report. If the user says to keep the location data, leave it.

## 7. Build and verify

```bash
PATH="$HOME/lib/miniconda3/envs/jekyll/bin:$PATH" bundle exec jekyll build
ruby .claude/skills/add-travel-photos/scripts/gallery_check.rb --site _site
```

If the local server is already running (see "Preview every change on the local server" in CLAUDE.md), skip `jekyll build`. The server rebuilds `_site/` by itself, so wait for its `...done in N seconds.` line and run only the check.

The build takes about 1 second, plus about half a second for each new photo, which gets three WebP sizes. The check passes when the place shows the expected count under both DISK and SITE, with no errors. If a place shows photos on disk but 0 in the built page, the folder name and `travel.yml` disagree; compare the FOLDER column with where the files actually are.

## 8. Report, and leave the commit to the user

Tell the user:
- which photos went into which folder, including any renames or conversions;
- what changed in `travel.yml`, `national_parks.yml` or the country shapes, including the coordinates used;
- anything you fixed (rotation, GPS) and anything still open from the checker's warnings;
- the link http://localhost:4000/beyond/, so the user can check the map on the local server.

Don't commit or push unless asked. Pushing to `master` publishes the live site. If the user asks you to commit, follow their style: short and lowercase, like `add IL & MO images`.

Optional: captions go in `photo_captions` in `travel.yml`, keyed by file name alone. Two folders that both contain `IMG_0123.JPG` would share one caption, so give a photo a distinctive name before captioning it.
