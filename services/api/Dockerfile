FROM ghcr.io/astral-sh/uv:0.12.6 AS uv
FROM python:3.12-slim AS base
WORKDIR /api
COPY --from=uv /uv /bin/uv
COPY services/api/pyproject.toml services/api/uv.lock ./
RUN uv sync --locked --no-dev --no-cache
ENV PATH="/api/.venv/bin:$PATH" PYTHONPATH=/api/src:/contracts:/repo/packages/storage/src
COPY packages/contracts/src/signlab_contracts/evaluation.py packages/contracts/src/signlab_contracts/training.py packages/contracts/src/signlab_contracts/architectures.py packages/contracts/src/signlab_contracts/model_stage.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/synthetic.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/features.py packages/contracts/src/signlab_contracts/presets.py packages/contracts/src/signlab_contracts/prepare.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/intake.py packages/contracts/src/signlab_contracts/jobs.py /contracts/signlab_contracts/
COPY packages/storage/src/ /repo/packages/storage/src/
COPY services/api/src/ src/

FROM base AS catalog
WORKDIR /repo
COPY packages/storage/migrations/ packages/storage/migrations/
COPY packages/contracts/desktop/ packages/contracts/desktop/
COPY legacy/runs.js legacy/
COPY tests/archive_reference.json tests/
COPY tools/ tools/
COPY apps/studio/resources/ apps/studio/resources/
USER 10001
CMD ["python", "-m", "tools.catalog"]

FROM base AS test
ENV MYPYPATH=/contracts:/repo/packages/storage/src
RUN uv sync --locked --no-cache
COPY packages/storage/migrations/ /repo/packages/storage/migrations/
COPY services/api/tests/ tests/
RUN ruff check --config pyproject.toml src tests && ruff format --check --config pyproject.toml src tests \
    && mypy src tests && python -m pytest -q

FROM base AS runtime
RUN mkdir /results && chown 10001 /results
USER 10001
CMD ["uvicorn", "signlab_api.app:create_app", "--factory", "--host", "0.0.0.0", "--workers", "1", "--no-access-log"]
