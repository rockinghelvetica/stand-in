# Mode B study

A web page that directs a live subject into the pose and expression of a reference photo,
one step at a time, in the words a photographer would use.

## Run it

```bash
./scripts/sample_frames.sh
```

Fit one person at a time. Each run peaks around 9 GB of memory.

```bash
for p in 1 3 4; do python -m standin.fit out/frames/person_$p --out out/person_$p.npz; done
```

```bash
python -m standin.fit same_person_images/set_02 --out out/person_2.npz
```

```bash
python -m standin.export_web out/person_{1,2,3,4}.npz
```

```bash
python -m http.server -d web/mode-b 8000
```

Then open http://localhost:8000. For your own pictures, pass `standin.fit` a photo, or a
folder of photos of one person.

## How it directs

**Pose first, one step at a time.** Turn, chin, tilt, then eyes. The three head moves add up
exactly only in that order, and the eyes have to follow the head. Each has its own arrow:
across the forehead, beside the cheek, over the crown, and out from the leading eye.

Where the target is a place people already know, the words name the place: "Face the
camera", "Straighten up", "Eyes on the lens". Anything else gets a direction. This is judged
from how the target head sits relative to the camera (`stance` in `web/mode-b/math.js`).

**Then the expression, in one go.** The subject hears a name ("Passport photo", "Duck
face") and the reference photo grows. No arrows. Names are written by hand per reference in
`web/mode-b/vibes.js`; a photo without one gets "Make this face".

**Parts only as a fallback.** If the named ask leaves something out, the page mentions the
one part that is furthest off, with arrows, then the next. Parts are jaw, lips, brows,
eyelids, cheeks and tongue, worded from GNM's OpenXR expression channels
(`web/mode-b/words.js`). "Pretend they don't quite get it" simulates a miss.

**Colour** marks which part is being asked for: blue for the head, red for the face, yellow
for the eyes and arrows. It drains as the move lands.

All sliders at 100% reproduce the reference pose and expression on the live person's own
face shape. Position and distance from the camera are ignored.

## Known limits

- A step counts as done within 3 degrees for the head, 6 for gaze, and 1.5 to 3.5 mm for
  the face. Those sit just above how much matching photos of different people differ, but
  were set from only a few pairs.
- Fits can mistake face shape for expression, so two people making the same face won't
  reach zero.
- Whether a name gets the face in one try is untested. The page only simulates it.
- The live side is a still photo. Nothing here has been tried on a moving person.
