#!/usr/bin/env bash
# Encodes an ambient clip for public/media/ from its source video:
#
#   scripts/encode-clip.sh path/to/source.mov welcome
#
# writes public/media/welcome.mp4 (H.264), welcome.webm (VP9) and
# welcome-poster.webp (the first frame), all 1280x720 at 30 fps with no audio
# and no metadata, and welcome-480.mp4, the same clip at 854x480 for phones
# (see Video.astro). The clips fill frames up to about 430 CSS px tall or 980
# CSS px wide, so 720p is enough. A source that is not 16:9 is refused: crop
# it first, so that nothing is cropped or stretched here. `npm test` checks
# what is in public/media/.
#
# Needs ffmpeg with libx264, libvpx-vp9 and libwebp. Afterwards, compare
# frames with the source at the size the clip is shown. /media/ is cached for
# 30 days (public/_headers), so give a replaced clip a new name if returning
# visitors must see it at once. The source stays outside the repository.
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo "usage: scripts/encode-clip.sh <source video> <name> [output folder]" >&2
  exit 2
fi
source_file="$1"
name="$2"
out="${3:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/public/media}"

if [[ ! $name =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]]; then
  echo "The name is lowercase words joined by hyphens, with no extension: $name" >&2
  exit 2
fi
IFS=, read -r width height < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$source_file")
if (( width * 9 != height * 16 )); then
  echo "The source is ${width}x${height}, which is not 16:9. Crop it first." >&2
  exit 1
fi

input=(-hide_banner -loglevel error -y -i "$source_file" -an -map_metadata -1 -pix_fmt yuv420p)
common=("${input[@]}" -vf "scale=1280:720:flags=lanczos,fps=30")
passlog="$(mktemp -d)"
trap 'rm -rf "$passlog"' EXIT

ffmpeg "${common[@]}" -c:v libx264 -preset veryslow -crf 24 -profile:v high -movflags +faststart "$out/$name.mp4"
ffmpeg "${input[@]}" -vf "scale=854:480:flags=lanczos,fps=30" -c:v libx264 -preset veryslow -crf 25 -profile:v high -movflags +faststart "$out/$name-480.mp4"
vp9=(-c:v libvpx-vp9 -crf 34 -b:v 0 -deadline good -cpu-used 1 -passlogfile "$passlog/vp9")
ffmpeg "${common[@]}" "${vp9[@]}" -pass 1 -f null /dev/null
ffmpeg "${common[@]}" "${vp9[@]}" -pass 2 "$out/$name.webm"
ffmpeg -hide_banner -loglevel error -y -i "$out/$name.mp4" -frames:v 1 -c:v libwebp -quality 80 "$out/$name-poster.webp"

ls -l "$out/$name.mp4" "$out/$name-480.mp4" "$out/$name.webm" "$out/$name-poster.webp"
