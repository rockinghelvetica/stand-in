# Local setup

## Install

Once per machine. macOS:

```bash
brew install uv ffmpeg llvm
```

Linux: install `uv` and `ffmpeg`; if rendering complains about LLVM, `sudo apt-get install libllvm18`.

Then, from the repo root:

```bash
./scripts/setup.sh
```

```bash
source scripts/env.sh
```

```bash
python scripts/fetch_weights.py --full
```

`setup.sh` clones GNM to `vendor/gnm` at a pinned commit and builds a Python 3.12
environment in `.venv` (about 3.5 GB). Weights go to `~/.cache/gnm` (about 3.5 GB;
without `--full`, about 85 MB). None of it is committed.

## Try it

```bash
mkdir -p out && python vendor/gnm/gnm/prediction/examples/fit_gnm_to_image.py --landmark_preset=edge_xxs --output=out/fit.png
```

Add `--input=photos/me.jpg` for your own picture. `photos/` and `out/` are gitignored.

## The models, and what they cost

Timed on a 4-core cloud CPU with no GPU, one image at a time. Only the ratios carry over
to other hardware.

| Piece | Does | Size | Time |
| :--- | :--- | ---: | ---: |
| GLR `edge_xxs` | 729 2D landmarks | 33 MB | 0.15 s |
| GLR `vit_large` | same, more accurate | 1.6 GB | 14 s |
| GMR `vit_large` | first guess at identity, expression, pose | 1.9 GB | 3.3 s |
| Fitter (JAX, up to 2000 steps) | refines the guess against landmarks | code | about 3 min |
| GNM Head | parameters to 17,821 vertices | 52 MB | 9 ms (NumPy) |

GMR has no small version.

## Vertex masks

GNM Head carries 46 vertex groups. Only three have soft edges:
`expression_basis_left_eye`, `expression_basis_right_eye` and
`expression_basis_mouth_nose_ears`. The anatomical ones (`left_brow_region`,
`chin_region`, ...) are all 0 or 1, so a smooth heat map would need them feathered.
