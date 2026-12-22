"""One deterministic CPU-only stage used by both execution paths."""

from itertools import pairwise

from signlab_contracts.synthetic import SyntheticInput, SyntheticOutput


def preprocess(manifest: SyntheticInput) -> SyntheticOutput:
    return SyntheticOutput(
        format="signlab-deltas/1",
        deltas=[b - a for a, b in pairwise(manifest.samples)],
    )
