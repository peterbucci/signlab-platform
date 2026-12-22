FROM ghcr.io/astral-sh/uv:0.12.6 AS uv
FROM python:3.12-slim
WORKDIR /worker
COPY --from=uv /uv /bin/uv
COPY services/worker/pyproject.toml services/worker/uv.lock ./
RUN uv sync --locked --only-group synthetic --no-cache
ENV PATH="/worker/.venv/bin:$PATH" PYTHONPATH=/worker/src:/contracts \
    OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1
COPY packages/contracts/src/signlab_contracts/synthetic.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/jobs.py /contracts/signlab_contracts/
RUN mkdir /results && chown 10001 /results
COPY packages/contracts/synthetic/manifest.json ./
COPY services/worker/src/signlab_worker/runner.py services/worker/src/signlab_worker/synthetic.py src/signlab_worker/
USER 10001
ENTRYPOINT ["python", "-m", "signlab_worker.runner"]
CMD ["--consume"]
