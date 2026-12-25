#!/usr/bin/env bash
# Encodes an ambient clip for public/media/ from the shots it is made of, in
# the order they are given:
#
#   scripts/encode-clip.sh welcome 11_greetingguests.mp4 14_enteringsanctuarywave.mp4 10_hallwaymingling.mp4
#
# writes public/media/welcome.mp4 (H.264), welcome.webm (VP9) and
# welcome-poster.webp (the first frame), all 1280x720 at 30 fps with no audio
# and no metadata, and welcome-480.mp4, the same clip at 854x480 for phones
# (see Video.astro). The clips fill frames up to about 430 CSS px tall or 980
# CSS px wide, so 720p is enough. A shot that is not 16:9 is refused: crop it
# first, so that nothing is cropped or stretched here. `npm test` checks what
# is in public/media/.
#
# The shots are the church's own footage, a second or three each, and stay
# outside the repository: they are in the Drive folder "christcentraleastbay
# clips". The clips on the site are made of these, whole and in this order:
#
#   welcome       11_greetingguests 14_enteringsanctuarywave 10_hallwaymingling
#   worship       29_worshipbandguitar 19_vocalistsinging 24_congregationstanding
#   refreshments  01_bagelprep 05_servingpastries 13_bageltray
#   community     02_smallgroupdiscussion 04_journaling 16_pewsfellowship
#
# welcome is encoded with WEBM_CRF=38. It has the most movement in it, and at
# the usual 34 its WebM comes out larger than its MP4, which a browser is
# offered second.
#
# CLIP_OUT=some/folder writes there instead, to look before replacing anything.
#
# Needs ffmpeg with libx264, libvpx-vp9 and libwebp. Afterwards, compare
# frames with the shots at the size the clip is shown. /media/ is cached for
# 30 days (public/_headers), so give a replaced clip a new name if returning
# visitors must see it at once.
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "usage: scripts/encode-clip.sh <name> <shot> [<shot> ...]" >&2
  exit 2
fi
name="$1"
shift
out="${CLIP_OUT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/public/media}"

if [[ ! $name =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]]; then
  echo "The name comes first, and is lowercase words joined by hyphens, with no extension: $name" >&2
  exit 2
fi

# The shots are decoded and joined in one filter. Joining them without
# decoding (ffmpeg's concat demuxer and -c copy) loses a frame or two at each
# cut of a phone's HEVC files.
inputs=()
joined=""
for shot in "$@"; do
  IFS=, read -r width height < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$shot")
  if (( width * 9 != height * 16 )); then
    echo "$shot is ${width}x${height}, which is not 16:9. Crop it first." >&2
    exit 1
  fi
  joined+="[$(( ${#inputs[@]} / 2 )):v]"
  inputs+=(-i "$shot")
done
joined+="concat=n=$#:v=1:a=0"

input=(-hide_banner -loglevel error -y "${inputs[@]}" -an -map_metadata -1 -pix_fmt yuv420p)
common=("${input[@]}" -filter_complex "$joined,scale=1280:720:flags=lanczos,fps=30")
passlog="$(mktemp -d)"
trap 'rm -rf "$passlog"' EXIT

ffmpeg "${common[@]}" -c:v libx264 -preset veryslow -crf 24 -profile:v high -movflags +faststart "$out/$name.mp4"
ffmpeg "${input[@]}" -filter_complex "$joined,scale=854:480:flags=lanczos,fps=30" -c:v libx264 -preset veryslow -crf 25 -profile:v high -movflags +faststart "$out/$name-480.mp4"
vp9=(-c:v libvpx-vp9 -crf "${WEBM_CRF:-34}" -b:v 0 -deadline good -cpu-used 1 -passlogfile "$passlog/vp9")
ffmpeg "${common[@]}" "${vp9[@]}" -pass 1 -f null /dev/null
ffmpeg "${common[@]}" "${vp9[@]}" -pass 2 "$out/$name.webm"
ffmpeg -hide_banner -loglevel error -y -i "$out/$name.mp4" -frames:v 1 -c:v libwebp -quality 80 "$out/$name-poster.webp"

ls -l "$out/$name.mp4" "$out/$name-480.mp4" "$out/$name.webm" "$out/$name-poster.webp"
