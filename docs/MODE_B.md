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

## The steps

| Step | What it is | Where its arrow goes |
| :--- | :--- | :--- |
| Turn, Chin, Lean | Head rotation, split into three moves that add up exactly when done in this order | Across the forehead, beside the cheek, over the crown |
| Gaze | Eye rotation within the head | Out from the leading eye |
| Jaw | How far the lower teeth move along GNM's OpenXR `jaw_drop` shape | On the skin that moves most, one per side |
| Lips, Brows, Eyelids, Cheeks, Tongue | The rest of the expression, divided by feathered regions | Same |

All ten at 100% reproduce the reference exactly, on the live person's own face shape.
Position and distance from the camera are ignored.

**Order** is head, eyes, face. Gaze has to follow the head: "look up" means something
different once the chin has dropped.

**Words** for the face come from GNM's OpenXR mapper, which describes an expression as 68
named amounts such as `outer_brow_raiser_r` or `jaw_drop`. Each step speaks for the channel
that differs most, and names a side if only one side should move (`web/mode-b/words.js`).

**How much at once:** the three head arrows and one gaze arrow each have their own place, so
they can share the screen. Face arrows can't: more than two and none of them read, so the
page never draws arrows for more than two face steps.

## Known limits

- A step counts as done within 3 degrees for the head, 6 for gaze, and 1.5 to 3.5 mm for
  the face. Those sit just above how much matching photos of different people differ, but
  were set from only a few pairs.
- Fits can mistake face shape for expression, so two people making the same face won't
  reach zero.
- The live side is a still photo. Nothing here has been tried on a moving person.
