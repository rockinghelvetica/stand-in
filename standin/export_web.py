"""Packs fitted heads into the data the Mode B web study loads.

  python -m standin.export_web out/set_01.npz out/set_02.npz
"""

import argparse
import base64
import json
import pathlib

import cv2
from gnm.shape import gnm_numpy
import numpy as np

HEAD = dict(
    version=gnm_numpy.GNMMajorVersion.V4, variant=gnm_numpy.GNMVariant.HEAD
)
UNIT = 2e-5  # int16 steps, in metres: 0.02 mm, up to 0.65 m

# Label -> the GNM vertex groups it gathers. Order is display order.
REGIONS = {
    'Brows': ('left_brow_region', 'middle_brow_region', 'right_brow_region'),
    'Eyelids': ('left_orbital_region', 'right_orbital_region'),
    'Nose': ('nose_region',),
    'Cheeks': (
        'left_cheek_region', 'right_cheek_region',
        'left_infraorbital_region', 'right_infraorbital_region',
        'left_zygomatic_region', 'right_zygomatic_region',
    ),
    'Lips': ('upper_lip_region', 'lower_lip_region'),
    'Chin': ('chin_region',),
    'Tongue': ('tongue',),
}  # pyformat: disable
KINDS = ('scleras', 'irises', 'pupils', 'upper_teeth_and_gums',
         'lower_teeth_and_gums', 'tongue')  # pyformat: disable


def pack(array: np.ndarray, dtype: str) -> str:
  return base64.b64encode(np.ascontiguousarray(array, dtype)).decode()


def metres(array: np.ndarray) -> str:
  steps = np.rint(array / UNIT)
  if np.abs(steps).max() > 32767:
    raise ValueError('Geometry does not fit in int16.')
  return pack(steps, '<i2')


def main() -> None:
  parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
  parser.add_argument('fits', nargs='+', type=pathlib.Path)
  parser.add_argument(
      '--out', type=pathlib.Path, default=pathlib.Path('web/mode-b/data')
  )
  args = parser.parse_args()
  args.out.mkdir(parents=True, exist_ok=True)

  gnm = gnm_numpy.GNM.from_remote(**HEAD)
  groups = dict(zip(gnm.vertex_group_names, np.asarray(gnm.vertex_groups)))

  # The corneas would hide the irises, so leave them out.
  cornea = groups['eye_exteriors'] > 0
  triangles = gnm.triangles[~cornea[gnm.triangles].any(axis=1)]

  # Where expression can move the head at all: feathered, unlike the regions.
  # The masks cross-fade where they meet, so add them rather than take the max.
  reach = np.sum(
      [v for k, v in groups.items() if k.startswith('expression_basis_')], 0
  ).clip(0, 1)
  region = np.zeros(gnm.num_vertices, np.uint8)
  for i, names in enumerate(REGIONS.values(), 1):
    region[np.max([groups[n] for n in names], 0) > 0] = i
  kind = np.zeros(gnm.num_vertices, np.uint8)
  for i, name in enumerate(KINDS, 1):
    kind[groups[name] > 0] = min(i, 4) if i < 6 else 5

  data = {
      'unit': UNIT,
      'triangles': pack(triangles, '<u2'),
      'weights': pack(gnm.skinning_weights.T, '<f4'),
      'parents': np.asarray(gnm.joint_parent_indices).tolist(),
      'reach': pack(np.rint(reach * 255), 'u1'),
      'region': pack(region, 'u1'),
      'regionNames': list(REGIONS),
      'kind': pack(kind, 'u1'),
      'people': [],
      'heads': [],
  }
  for person, path in enumerate(args.fits):
    fit = np.load(path)
    if not np.allclose(fit['world_to_camera'], np.eye(4), atol=1e-5):
      raise ValueError('Expected the camera at the origin.')
    identity = fit['identity'][0]
    no_expression = np.zeros(gnm.expression_basis.shape[0], np.float32)
    bind = gnm.vertex_positions_bind_pose(identity, no_expression)
    data['people'].append({
        'bind': metres(bind),
        'joints': gnm.joint_positions_bind_pose(identity).tolist(),
    })
    for frame, expression in enumerate(fit['expression']):
      rotations = fit['rotations'][frame]
      if gnm.rotation_frame.name == 'BONE_ALIGNED':
        rotations = gnm.bone_aligned_to_world_aligned_rotations(rotations)
      image = fit['images'][frame]
      name = f'{path.stem}_{frame + 1}.jpg'
      cv2.imwrite(str(args.out / name), image[..., ::-1])
      data['heads'].append({
          'photo': f'data/{name}',
          'person': person,
          'size': [image.shape[1], image.shape[0]],
          'camera': fit['camera_to_image'][frame].tolist(),
          'rotations': np.asarray(rotations).tolist(),
          'translation': fit['translation'][frame].tolist(),
          # Linear in the coefficients, so this holds for any identity.
          'expression': metres(
              np.tensordot(expression, gnm.expression_basis, 1)
          ),
      })
  target = args.out / 'heads.json'
  target.write_text(json.dumps(data))
  print(f'{len(data["heads"])} heads, {target.stat().st_size / 1e6:.1f} MB')


if __name__ == '__main__':
  main()
