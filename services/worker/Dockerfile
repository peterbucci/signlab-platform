FROM ghcr.io/astral-sh/uv:0.12.6 AS uv
FROM python:3.12-slim
WORKDIR /worker
COPY --from=uv /uv /bin/uv
COPY services/worker/pyproject.toml services/worker/uv.lock ./
RUN uv sync --locked --only-group intake --no-cache
RUN apt-get update && apt-get install -y --no-install-recommends libegl1 libgles2 libgl1 libportaudio2 libglib2.0-0t64
COPY packages/storage/src/ /repo/packages/storage/src/
COPY packages/contracts/landmarks/ /repo/packages/contracts/landmarks/
COPY packages/contracts/src/signlab_contracts/features.py packages/contracts/src/signlab_contracts/presets.py packages/contracts/src/signlab_contracts/prepare.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/architectures.py packages/contracts/src/signlab_contracts/model_stage.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/intake.py /contracts/signlab_contracts/
COPY services/worker/src/signlab_worker/extraction/ /repo/services/worker/src/signlab_worker/extraction/
COPY packages/contracts/desktop/ /repo/packages/contracts/desktop/
COPY services/worker/src/signlab_worker/features/ /repo/services/worker/src/signlab_worker/features/
COPY services/worker/src/signlab_worker/training/ /repo/services/worker/src/signlab_worker/training/
COPY services/worker/src/signlab_worker/prepare.py services/worker/src/signlab_worker/desktop_preprocessing.py /repo/services/worker/src/signlab_worker/
COPY services/worker/src/signlab_worker/intake.py services/worker/src/signlab_worker/extract_job.py /repo/services/worker/src/signlab_worker/
ENV PATH="/worker/.venv/bin:$PATH" PYTHONPATH=/worker/src:/contracts:/repo/packages/storage/src:/repo/services/worker/src \
    OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 MPLCONFIGDIR=/tmp/matplotlib
COPY packages/contracts/src/signlab_contracts/synthetic.py /contracts/signlab_contracts/
COPY packages/contracts/src/signlab_contracts/jobs.py /contracts/signlab_contracts/
RUN mkdir /results && chown 10001 /results
COPY packages/contracts/synthetic/manifest.json ./
COPY services/worker/src/signlab_worker/runner.py services/worker/src/signlab_worker/synthetic.py src/signlab_worker/
USER 10001
RUN python -c "import av, mediapipe"
ENTRYPOINT ["python", "-m", "signlab_worker.runner"]
CMD ["--consume"]
