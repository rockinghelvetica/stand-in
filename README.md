Cold start: this will be a camera tool that takes a reference photo, derives a fitted 3D GNM head, 
and then provides the Pose and/or Expression targets for a photographic subject in live preview.

Mode A takes the identity of the stand-in model and applies the reference pose & expression. It might
feel kind of like stepping into a bust of yourself from another moment in time.

Mode B works much like the GNM project's own demos except that the mesh is recolored like a heat map
based on pose and expression deltas with the original (identity is not considered). For communicating differences
we may need to think about how these concepts are weighted to the mesh, visually, as they might overlap? relevant: the
existing work in soft vertex masks in this project

Mode C puts a live mesh and the target reference mesh in parallel scenes with a camera view representation; the target 
setup is normalized to the live camera setup opposed to its original, or vice versa. For example, the stand-in's
live fitted mesh might be shown distorted by a wide-angle camera that matches the reference.

The new Google GNM head prediction pipeline is our basis
[https://github.com/google/GNM/blob/main/gnm/prediction/README.md](https://github.com/google/GNM/blob/main/gnm/prediction/README.md)

git clone https://github.com/google/gnm.git
cd gnm
pip install -e ".[predict-all]"

Local setup: [docs/SETUP.md](docs/SETUP.md)

Mode B study: [docs/MODE_B.md](docs/MODE_B.md)
