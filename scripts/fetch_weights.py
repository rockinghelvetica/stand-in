"""Downloads GNM weights into the local cache (~/.cache/gnm).

  python scripts/fetch_weights.py          # head model + edge landmarks (small)
  python scripts/fetch_weights.py --full   # also the two ViT-L models (~3.5 GB)
"""

from concurrent import futures
import sys

from gnm.prediction.models import catalog
from gnm.prediction.predictors import gmr
from gnm.prediction.predictors import landmarks
from gnm.shape import gnm_numpy

HEAD = dict(
    version=gnm_numpy.GNMMajorVersion.V4, variant=gnm_numpy.GNMVariant.HEAD
)


def main(full: bool) -> None:
  glr = catalog.LandmarkModelPreset
  jobs = {
      'GNM Head': lambda: gnm_numpy.GNM.from_remote(**HEAD),
      'GLR edge_xxs': lambda: landmarks.LandmarkModel.from_remote(
          **HEAD, preset=glr.EDGE_XXS
      ),
  }
  if full:
    jobs['GLR vit_large'] = lambda: landmarks.LandmarkModel.from_remote(
        **HEAD, preset=glr.VIT_LARGE
    )
    jobs['GMR vit_large'] = lambda: gmr.GMRModel.from_remote(
        **HEAD, preset=catalog.GMRModelPreset.VIT_LARGE
    )
  with futures.ThreadPoolExecutor() as pool:
    pending = {pool.submit(job): name for name, job in jobs.items()}
    for done in futures.as_completed(pending):
      done.result()
      print(f'{pending[done]}: ok', flush=True)


if __name__ == '__main__':
  main('--full' in sys.argv[1:])
