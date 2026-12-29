#!/bin/zsh
set -euo pipefail
frames=${1:?Usage: scripts/demo/encode.sh <frames folder> <out.mp4>}
frames=${frames:A}
out=${2:?Usage: scripts/demo/encode.sh <frames folder> <out.mp4>}
mkdir -p "${out:h}"
out=${out:A}

if command -v ffmpeg >/dev/null; then
  ff() { ffmpeg -y -loglevel error "$@" }
  in=$frames dest=${out:h}
else
  ff() { docker run --rm -v "$frames:/frames:ro" -v "${out:h}:/out" "${FFMPEG_IMAGE:-linuxserver/ffmpeg}" -y -loglevel error "$@" }
  in=/frames dest=/out
fi

# x264 wants even sides; a window filling a Linux screen comes out a pixel short.
video='crop=trunc(iw/2)*2:trunc(ih/2)*2'
sheet='fps=1/3,scale=640:-1,tile=4x5:padding=4'
ff -framerate 25 -i "$in/%05d.jpg" -filter_complex "[0:v]split[all][some];[all]${video}[video];[some]${sheet}[sheet]" \
  -map '[video]' -c:v libx264 -preset veryfast -pix_fmt yuv420p -crf 20 -movflags +faststart "$dest/${out:t}" \
  -map '[sheet]' -frames:v 1 -update 1 "$dest/${out:t:r}-sheet.jpg"
