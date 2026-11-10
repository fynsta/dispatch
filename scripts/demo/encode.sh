#!/bin/zsh
# Turns the frames record.cjs wrote (25 a second) into an .mp4, and a contact sheet of a still every 3 seconds beside
# it. Uses ffmpeg if it is installed, else ffmpeg in Docker.
#
#   scripts/demo/encode.sh <frames folder> <out.mp4>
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
  # The frames and the output folder are mounted where ffmpeg in the container finds them.
  ff() { docker run --rm -v "$frames:/frames:ro" -v "${out:h}:/out" "${FFMPEG_IMAGE:-linuxserver/ffmpeg}" -y -loglevel error "$@" }
  in=/frames dest=/out
fi

# x264 wants even sides, and a window that fills a Linux screen comes out a pixel short of the size it asked for.
ff -framerate 25 -i "$in/%05d.jpg" -vf 'crop=trunc(iw/2)*2:trunc(ih/2)*2' -c:v libx264 -pix_fmt yuv420p -crf 20 -movflags +faststart "$dest/${out:t}"
ff -framerate 25 -i "$in/%05d.jpg" -vf 'fps=1/3,scale=640:-1,tile=4x5:padding=4' -frames:v 1 -update 1 "$dest/${out:t:r}-sheet.jpg"
