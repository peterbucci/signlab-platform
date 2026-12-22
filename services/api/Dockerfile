FROM ghcr.io/astral-sh/uv:0.12.6 AS uv
FROM python:3.12-slim AS base
WORKDIR /api
COPY --from=uv /uv /bin/uv
COPY services/api/pyproject.toml services/api/uv.lock ./
RUN uv sync --locked --no-dev --no-cache
ENV PATH="/api/.venv/bin:$PATH" PYTHONPATH=/api/src:/contracts
COPY packages/contracts/src/signlab_contracts/synthetic.py /contracts/signlab_contracts/
COPY services/api/src/ src/

FROM base AS test
ENV MYPYPATH=/contracts
RUN uv sync --locked --no-cache
COPY services/api/tests/ tests/
RUN ruff check --config pyproject.toml src tests && ruff format --check --config pyproject.toml src tests \
    && mypy src tests && python -m pytest -q

FROM base AS runtime
USER 10001
CMD ["uvicorn", "signlab_api.app:create_app", "--factory", "--host", "0.0.0.0", "--workers", "1", "--no-access-log"]
