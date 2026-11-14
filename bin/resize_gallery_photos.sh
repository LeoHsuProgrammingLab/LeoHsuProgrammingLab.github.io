#!/usr/bin/env bash
#
# Shrink oversized travel photos in assets/img/gallery/ before they reach git.
#
# The site never displays an image wider than 1400px, so a 5000px phone photo is
# storage you pay for in the repo, in the GitHub Pages 1 GB budget, and in the
# 10-minute Pages build every single time it runs. This resizes anything larger
# than it needs to be, in place.
#
# It also bakes in EXIF rotation, so portrait photos cannot come out sideways
# in the generated WebP copies.
#
# Uses ImageMagick (magick) when installed, and falls back to macOS's built-in
# sips otherwise, so it works on a stock Mac with nothing extra installed.
#
# Usage
#   bin/resize_gallery_photos.sh              scan every photo in the gallery
#   bin/resize_gallery_photos.sh --staged     only photos staged for commit
#   bin/resize_gallery_photos.sh --check      report what would change, touch nothing
#   bin/resize_gallery_photos.sh --install-hook
#                                             run it automatically on every commit
#
# Untouched originals are copied to .photo-originals/ first. That folder is
# git-ignored, so it never leaves your machine, and nothing is destroyed.

set -euo pipefail

MAX_EDGE=2000          # px on the long side; the site tops out at 1400
MAX_BYTES=$((1536*1024))  # 1.5 MB
QUALITY=85
MARKER="gallery-resized"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GALLERY="$ROOT/assets/img/gallery"
BACKUP="$ROOT/.photo-originals"

MODE="all"
case "${1:-}" in
  --staged) MODE="staged" ;;
  --check)  MODE="check" ;;
  --install-hook) MODE="install" ;;
  "") ;;
  *) echo "unknown option: $1" >&2; exit 2 ;;
esac

# ---------------------------------------------------------------- install hook
if [ "$MODE" = "install" ]; then
  HOOK="$ROOT/.git/hooks/pre-commit"
  cat > "$HOOK" <<'HOOK_BODY'
#!/usr/bin/env bash
# Installed by bin/resize_gallery_photos.sh --install-hook
exec "$(git rev-parse --show-toplevel)/bin/resize_gallery_photos.sh" --staged
HOOK_BODY
  chmod +x "$HOOK"
  echo "Installed $HOOK"
  echo "Gallery photos will now be resized automatically when you commit them."
  exit 0
fi

# ImageMagick when it is installed. Otherwise macOS's built-in sips does the
# pixel work, with a few lines of stdlib Python for the JPEG metadata.
if command -v magick >/dev/null 2>&1; then
  TOOL=magick
elif command -v sips >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
  TOOL=sips
else
  echo "resize_gallery_photos: neither ImageMagick (magick) nor macOS sips found, skipping." >&2
  exit 0
fi

# jpeg_meta info FILE           -> "<exif orientation> <comment or ->"
# jpeg_meta finish FILE MARKER  -> drop EXIF/XMP and old comments, add MARKER
#
# sips rotates the pixels but leaves the EXIF tag saying they still need
# rotating, so a browser would turn the photo a second time. Dropping the EXIF
# block afterwards matches what `magick -strip` does (and drops GPS with it).
jpeg_meta() {
  python3 -I - "$@" <<'PY'
import struct, sys

def segments(data):
    """(marker, start, end) for each header segment before the image data."""
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xDA:  # start of scan
            return
        end = i + 2 + struct.unpack(">H", data[i + 2:i + 4])[0]
        yield marker, i, end
        i = end

def orientation(data):
    for marker, start, end in segments(data):
        seg = data[start + 4:end]
        if marker == 0xE1 and seg[:6] == b"Exif\0\0":
            tiff = seg[6:]
            bo = "<" if tiff[:2] == b"II" else ">"
            ifd = struct.unpack(bo + "I", tiff[4:8])[0]
            for k in range(struct.unpack(bo + "H", tiff[ifd:ifd + 2])[0]):
                entry = tiff[ifd + 2 + 12 * k:ifd + 14 + 12 * k]
                if struct.unpack(bo + "H", entry[:2])[0] == 0x0112:
                    return struct.unpack(bo + "H", entry[8:10])[0]
    return 1

def comment(data):
    for marker, start, end in segments(data):
        if marker == 0xFE:
            return data[start + 4:end].decode("latin-1").strip(" \0") or "-"
    return "-"

cmd, path = sys.argv[1], sys.argv[2]
data = open(path, "rb").read()
if data[:2] != b"\xff\xd8":
    sys.exit("not a JPEG: " + path)

if cmd == "info":
    print(orientation(data), comment(data))
elif cmd == "finish":
    out, last = bytearray(data[:2]), 2
    for marker, start, end in segments(data):
        if marker not in (0xE1, 0xFE):  # keep JFIF, ICC profile, tables
            out += data[start:end]
        last = end
    com = sys.argv[3].encode()
    out += b"\xff\xfe" + struct.pack(">H", len(com) + 2) + com
    out += data[last:]
    open(path, "wb").write(out)
PY
}

# sips_resize SRC OUT EXT EDGE ORIENTATION
# Rotations happen on a lossless TIFF so the JPEG is encoded exactly once.
sips_resize() {
  local src="$1" out="$2" ext="$3" edge="$4" orient="$5"
  local size=()
  [ "$edge" -gt "$MAX_EDGE" ] && size=(-Z "$MAX_EDGE")
  if [ "$ext" = png ]; then
    sips -s format png ${size[@]+"${size[@]}"} "$src" --out "$out.png" >/dev/null
    mv "$out.png" "$out"
    return
  fi
  local work="$out.tiff"   # sips wants output suffixes that match the format
  sips -s format tiff ${size[@]+"${size[@]}"} "$src" --out "$work" >/dev/null
  case "$orient" in            # EXIF orientation -> upright pixels
    2) sips -f horizontal "$work" ;;
    3) sips -r 180 "$work" ;;
    4) sips -f vertical "$work" ;;
    5) sips -r 90 "$work" && sips -f horizontal "$work" ;;
    6) sips -r 90 "$work" ;;
    7) sips -r 90 "$work" && sips -f vertical "$work" ;;
    8) sips -r 270 "$work" ;;
  esac >/dev/null
  sips -s format jpeg -s formatOptions "$QUALITY" "$work" --out "$out.jpg" >/dev/null
  rm -f "$work"
  jpeg_meta finish "$out.jpg" "$MARKER"
  mv "$out.jpg" "$out"
}

[ -d "$GALLERY" ] || exit 0

# ------------------------------------------------------------------ file list
files=()
if [ "$MODE" = "staged" ]; then
  while IFS= read -r f; do
    [ -n "$f" ] && [ -f "$ROOT/$f" ] && files+=("$ROOT/$f")
  done < <(git -C "$ROOT" diff --cached --name-only --diff-filter=ACMR \
            -- 'assets/img/gallery/*.jpg' 'assets/img/gallery/*.jpeg' \
               'assets/img/gallery/*.JPG' 'assets/img/gallery/*.JPEG' \
               'assets/img/gallery/*.png' 'assets/img/gallery/*.PNG' 2>/dev/null || true)
else
  while IFS= read -r f; do
    files+=("$f")
  done < <(find "$GALLERY" -type f \
            \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) | sort)
fi

[ ${#files[@]} -eq 0 ] && exit 0

# ------------------------------------------------------------------- the work
changed=0
before_total=0
after_total=0

for f in "${files[@]}"; do
  bytes=$(stat -f%z "$f" 2>/dev/null || stat -c%s "$f")
  ext=$(printf '%s' "${f##*.}" | tr '[:upper:]' '[:lower:]')
  w="" h="" comment="" orient=1
  if [ "$TOOL" = magick ]; then
    read -r w h comment < <(magick identify -format '%w %h %c\n' "$f[0]" 2>/dev/null | head -1)
  else
    read -r w h < <(sips -g pixelWidth -g pixelHeight "$f" 2>/dev/null |
                    awk '/pixelWidth/ {w=$2} /pixelHeight/ {h=$2} END {if (w) print w, h}')
    if [ "$ext" != png ]; then
      read -r orient comment < <(jpeg_meta info "$f" 2>/dev/null || echo "1 -")
    fi
  fi
  [ -z "${w:-}" ] && continue
  edge=$(( w > h ? w : h ))

  # sips cannot shrink a PNG without shrinking its pixels, so a PNG that is
  # already small enough is left as it is.
  if [ "$TOOL" = sips ] && [ "$ext" = png ] && [ "$edge" -le "$MAX_EDGE" ]; then
    continue
  fi

  # Already processed once and within budget: leave it alone, so repeated runs
  # cannot re-encode the same file down to mush.
  if [ "${comment:-}" = "$MARKER" ] && [ "$edge" -le "$MAX_EDGE" ]; then
    continue
  fi
  if [ "$edge" -le "$MAX_EDGE" ] && [ "$bytes" -le "$MAX_BYTES" ]; then
    continue
  fi

  rel="${f#"$ROOT"/}"
  if [ "$MODE" = "check" ]; then
    printf '  would resize  %-58s %sx%s  %.2f MB\n' "$rel" "$w" "$h" "$(echo "scale=2; $bytes/1048576" | bc)"
    changed=$((changed+1))
    continue
  fi

  # Keep an untouched copy outside git before rewriting anything.
  dest="$BACKUP/$rel"
  if [ ! -f "$dest" ]; then
    mkdir -p "$(dirname "$dest")"
    cp -p "$f" "$dest"
  fi

  tmp="$(mktemp "${TMPDIR:-/tmp}/gallery-resize.XXXXXX")"
  if [ "$TOOL" = magick ]; then
    magick "$f" -auto-orient -strip \
      -resize "${MAX_EDGE}x${MAX_EDGE}>" -quality "$QUALITY" \
      -set comment "$MARKER" "${f##*.}:$tmp"
  else
    sips_resize "$f" "$tmp" "$ext" "$edge" "$orient"
  fi
  mv "$tmp" "$f"

  after=$(stat -f%z "$f" 2>/dev/null || stat -c%s "$f")
  if [ "$TOOL" = magick ]; then
    nw=$(magick identify -format '%wx%h' "$f[0]")
  else
    nw=$(sips -g pixelWidth -g pixelHeight "$f" | awk '/pixelWidth/ {w=$2} /pixelHeight/ {h=$2} END {print w "x" h}')
  fi
  printf '  resized  %-52s %.2f MB -> %.2f MB  (%s)\n' \
    "$rel" "$(echo "scale=2; $bytes/1048576" | bc)" \
    "$(echo "scale=2; $after/1048576" | bc)" "$nw"

  before_total=$((before_total + bytes))
  after_total=$((after_total + after))
  changed=$((changed+1))

  # A pre-commit run has to re-stage what it just rewrote.
  [ "$MODE" = "staged" ] && git -C "$ROOT" add -- "$rel"
done

if [ "$changed" -gt 0 ] && [ "$MODE" != "check" ]; then
  printf '  %s photo(s) resized, %.1f MB saved. Originals kept in .photo-originals/\n' \
    "$changed" "$(echo "scale=1; ($before_total-$after_total)/1048576" | bc)"
fi
exit 0
