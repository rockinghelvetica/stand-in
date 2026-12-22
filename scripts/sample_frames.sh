#!/usr/bin/env bash
# Pulls the study's photos out of GNM's sample clips: four frames per person.
# Persons 1 and 4 share a near-identical smile; 2 and 3 a near-identical neutral.
# Person 2 is GNM's own set, same_person_images/set_02.
set -euo pipefail
cd "$(dirname "$0")/.."
clips=vendor/gnm/gnm/prediction/fitter/sample_data/video
grab() { # person, frame numbers from 0
  local person=$1 frame n=0; shift
  mkdir -p "out/frames/person_$person"
  for frame in "$@"; do
    n=$((n + 1))
    ffmpeg -loglevel error -y -i "$clips/set_0$person/clip_01.mp4" \
      -vf "select=eq(n\,$frame)" -frames:v 1 -q:v 2 "out/frames/person_$person/$n.jpg"
  done
}
grab 1 10 35 65 81
grab 3 9 28 44 78
grab 4 0 39 54 75
