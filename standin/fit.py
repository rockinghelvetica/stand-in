"""Fits GNM heads to photos and caches the parameters.

  python -m standin.fit photos/me.jpg --out out/me.npz
  python -m standin.fit same_person_images/set_01 --out out/set_01.npz

The input is an image, a folder of photos of ONE person (identity is then shared
between them), or the name of a sample bundled with GNM.
"""

import argparse
import dataclasses
import pathlib

from gnm.prediction import gnm_loader
from gnm.prediction.fitter import collection as collection_module
from gnm.prediction.fitter import first_order_fitter
from gnm.prediction.fitter import forward
from gnm.prediction.fitter import parameters as parameters_module
from gnm.prediction.fitter import sample_data_loader
from gnm.prediction.fitter.losses import face_losses
from gnm.prediction.fitter.processors import box
from gnm.prediction.fitter.processors import gmr as gmr_processor
from gnm.prediction.fitter.processors import intrinsics
from gnm.prediction.fitter.processors import landmark_weights
from gnm.prediction.fitter.processors import landmarks as landmarks_processor
from gnm.prediction.fitter.processors import pipeline
from gnm.prediction.fitter.processors import pnp_initializer
from gnm.prediction.fitter.scenarios import collection_builder
from gnm.prediction.fitter.scenarios import presets
from gnm.prediction.fitter.scenarios import scenario
from gnm.prediction.models import catalog
from gnm.prediction.predictors import gmr
from gnm.prediction.predictors import landmarks
from gnm.prediction.predictors.detectors import iterative_detector
from gnm.shape import gnm_jax
from gnm.shape import gnm_numpy
import numpy as np

HEAD = dict(
    version=gnm_numpy.GNMMajorVersion.V4, variant=gnm_numpy.GNMVariant.HEAD
)
PRESETS = {
    scenario.Scenario.SINGLE_PERSON_IMAGE: presets.single_image_preset,
    scenario.Scenario.SINGLE_PERSON_IMAGES: presets.same_person_preset,
}


def fit(source: str, landmark_preset: str, steps: int | None) -> dict:
  sample = sample_data_loader.load_sample(source)
  if sample.scenario not in PRESETS:
    raise ValueError(f'Expected photos of one person, got {sample.scenario}.')

  landmark_model = landmarks.LandmarkModel.from_remote(
      **HEAD, preset=catalog.LandmarkModelPreset(landmark_preset)
  )
  gmr_model = gmr.GMRModel.from_remote(
      **HEAD,
      preset=catalog.GMRModelPreset.VIT_LARGE,
      signature='inference_with_camera_to_image',
  )
  gnm_np = gnm_loader.load_gnm_from_remote(gnm_numpy.GNM, **HEAD)
  gnm_jnp = gnm_jax.GNM.from_gnm(gnm_np)

  stages = PRESETS[sample.scenario]()
  if steps:
    stages = tuple(
        dataclasses.replace(
            s,
            num_steps=steps,
            learning_rate=presets.warmup_cosine_schedule(steps),
        )
        for s in stages
    )
  builder = collection_builder.CollectionBuilder.from_scenario(
      sample.scenario, gnm_np=gnm_np, image_processor=sample.image_processor
  )
  observations, fitted = pipeline.ProcessorPipeline(
      processors=(
          builder.processors[0],
          box.IndependentImageBoxProcessor(
              detector=iterative_detector.IterativeDetector(
                  model=landmark_model
              )
          ),
          landmarks_processor.DenseLandmarksProcessor(
              model=landmark_model, refinement_steps=0
          ),
          *builder.processors[1:],
          landmark_weights.OutOfFrameWeightsProcessor(),
          intrinsics.IntrinsicsFromImageSizeProcessor(),
          gmr_processor.GMRProcessor(model=gmr_model, gnm_np=gnm_np),
          pnp_initializer.GNMPnPInitializer(gnm_np=gnm_np),
          first_order_fitter.FirstOrderFitter(
              stages=stages,
              forward_fn=lambda parameters, collection: (
                  forward.landmark_fitting_forward(
                      gnm_jnp=gnm_jnp,
                      parameters=parameters,
                      collection=collection,
                  )
              ),
              losses=face_losses.build_face_loss(gnm_np=gnm_np),
              verbose=True,
          ),
      )
  ).process(
      collection_module.Collection(), parameters_module.FittingParameters()
  )

  # Batch axes are (people, frames, views); there is one person and one view.
  shape = observations.batch_shape
  head = fitted.gnm.broadcast_to((shape[0], shape[1], 1))
  world_to_camera, camera_to_image = fitted.camera.broadcast_to(
      shape
  ).get_opencv_matrices()[:2]
  result = {
      'identity': head.identity.value,
      'expression': head.expression.value,
      'rotations': head.rotations.value,
      'translation': head.translation.value,
      'world_to_camera': world_to_camera,
      'camera_to_image': camera_to_image,
  }
  result = {k: np.asarray(v, np.float32)[0, :, 0] for k, v in result.items()}
  images = np.asarray(sample.images)
  result['images'] = images.reshape(-1, *images.shape[-3:])
  return result


def main() -> None:
  parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
  parser.add_argument('source')
  parser.add_argument('--out', type=pathlib.Path, required=True)
  parser.add_argument(
      '--landmarks', choices=['vit_large', 'edge_xxs'], default='vit_large'
  )
  parser.add_argument('--steps', type=int, help='override the 2000-step preset')
  args = parser.parse_args()
  result = fit(args.source, args.landmarks, args.steps)
  args.out.parent.mkdir(parents=True, exist_ok=True)
  np.savez_compressed(args.out, **result)
  print(f'Saved {len(result["expression"])} fitted head(s) to {args.out}')


if __name__ == '__main__':
  main()
