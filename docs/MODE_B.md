# Mode B study

A web page for judging how a heat map should show pose and expression differences on one mesh.

## Run it

```bash
python -m standin.fit same_person_images/set_01 --out out/set_01.npz
```

```bash
python -m standin.fit same_person_images/set_02 --out out/set_02.npz
```

```bash
python -m standin.export_web out/set_01.npz out/set_02.npz
```

```bash
python -m http.server -d web/mode-b 8000
```

Then open http://localhost:8000. Run the fits one at a time: each peaked around 9 GB of
memory. For your own pictures, pass a photo, or a folder of photos of one person.

## What is compared

- **Expression:** GNM adds expression to the head as offsets that don't depend on identity.
  Subtracting the two sets of offsets gives, for every vertex, how far and which way it should move.
- **Pose:** the rotation from the live head to the reference head as the camera sees them,
  split into turn, tilt and lean from the subject's side. Position and distance are ignored.
- **Gaze:** eye rotation relative to the head. It tints the whites of the eyes.

## Sharing the mesh

| Treatment | Rule |
| :--- | :--- |
| By region | Pose colours what expression can't reach (scalp, neck, shoulders); expression colours the face |
| Pose first | All pose until within 12°, then the face hands over to expression, fully by 4° |
| One heat | Total distance each vertex must travel |

The regions come from GNM's three soft `expression_basis_*` masks. Add them; taking their
maximum leaves a seam down the forehead and nose.

## Known limits

- Fits can mistake face shape for expression, so two people making the same face won't
  reach zero. More photos of a person should reduce this.
- The full-heat levels (20°, 8 mm) are guesses to tune by eye.
- The tongue counts in the bars even when the mouth hides it.
