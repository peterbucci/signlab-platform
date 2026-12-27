"""One deterministic CPU-only stage used by both execution paths."""

from collections.abc import Callable
from itertools import pairwise

from signlab_contracts.synthetic import SyntheticInput, SyntheticOutput


def preprocess(
    manifest: SyntheticInput, report: Callable[[int, int], None] | None = None
) -> SyntheticOutput:
    deltas = []
    for a, b in pairwise(manifest.samples):
        deltas.append(b - a)
        if report:
            report(len(deltas), len(manifest.samples) - 1)
    return SyntheticOutput(format="signlab-deltas/1", deltas=deltas)
