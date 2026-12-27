import hashlib

import numpy as np
import pytest
from signlab_contracts.evaluation import COHORTS, TENSORS, Cohort

from signlab_worker.training.inputs import Prepared


@pytest.mark.parametrize("cohort", COHORTS)
def test_frozen_tensors_and_cross_partition_rejection(cohort: Cohort) -> None:
    from signlab_worker.training.evaluate import holdout

    example = np.zeros((1, 30, 126), dtype=np.float32)
    label = np.zeros(1, dtype=np.int64)
    blank = (example, label)
    values, truth = holdout(cohort, Prepared("generated", blank, blank))
    assert values.shape == (20, 30, 126) and truth == list(range(5)) * 4
    assert hashlib.sha256(values.astype("<f4").tobytes()).hexdigest() == TENSORS[cohort]
    overlap = (values[-1:], label)
    for source in (Prepared("generated", overlap, blank), Prepared("generated", blank, overlap)):
        with pytest.raises(ValueError, match="Ineligible"):
            holdout(cohort, source)
