#!/bin/sh
# Whole film, start to finish. OUT = an empty work folder; needs join, mux and soundcheck built there. Takes several minutes: run it in the background.
set -e
node video/shoot.mjs; node video/mix.mjs; afconvert -f m4af -d aac -b 128000 "$OUT/voice.wav" "$OUT/voice.m4a"
"$OUT/join" "$OUT" "$OUT/film.mp4"; "$OUT/mux" "$OUT/film.mp4" "$OUT/voice.m4a" "$OUT/rough.mp4"; "$OUT/soundcheck" "$OUT/voice.m4a" "$OUT/rough.mp4"
cp "$OUT/rough.mp4" "video/$1"; cp "$OUT/captions.srt" video/captions.srt; echo FINISHED
