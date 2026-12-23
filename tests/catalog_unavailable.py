"""Isolated PostgreSQL rehearsal only. One checked source is unavailable to this process."""

from unittest.mock import patch

from signlab_storage import LocalStore, StorageError
from signlab_worker.runner import consume_once

verify = LocalStore.verify


def unavailable(self, key):
    if not key.startswith("processed-"):
        alias, relative, record = self._source(key)
        if alias != "fixtures" or record.origin != "synthetic":
            raise RuntimeError("Expected generated inputs only")
        if relative == "input2.npy":
            raise StorageError("missing")
    return verify(self, key)


with patch.object(LocalStore, "verify", unavailable):
    consume_once()
