# syntax=docker/dockerfile:1
# Built from the workspace root: docker build --file apps/speech/Dockerfile .
# The models are part of the image, each checked against its SHA-256: the running service
# downloads nothing and needs no way out to the internet. Run it with a read-only file
# system, without swap, and never on a public address (README.md).
FROM ghcr.io/astral-sh/uv:0.9.18-python3.12-bookworm-slim AS packages
WORKDIR /app
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never
COPY apps/speech/pyproject.toml apps/speech/uv.lock ./
RUN uv sync --frozen --no-dev

FROM python:3.12-slim-bookworm AS models
WORKDIR /model
ARG PARAKEET=https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e
ADD --chmod=444 --checksum=sha256:9aae7296cc0207f48dab8f983a8a359ec21cf7bdc224d0e70af1a817681cc441 ${PARAKEET}/encoder-model.int8.onnx ./
ADD --chmod=444 --checksum=sha256:4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0 ${PARAKEET}/decoder_joint-model.int8.onnx ./
ADD --chmod=444 --checksum=sha256:d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d ${PARAKEET}/vocab.txt ./
ADD --chmod=444 --checksum=sha256:eaab520009b972fb278a2ecdadb80661031aac7d14cda8b23b6a89eefe1ddd1c ${PARAKEET}/config.json ./
ADD --chmod=444 --checksum=sha256:057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25 https://huggingface.co/onnx-community/pyannote-segmentation-3.0/resolve/733a93b6473d019a773298e08cefa686894b1854/onnx/model.onnx ./segmentation-3.0.onnx
ADD --chmod=444 --checksum=sha256:ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx ./wespeaker-resnet34-lm.onnx

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=4175 \
    ORT_DISABLE_TELEMETRY=1 \
    CLEMII_SPEECH_MODEL_DIR=/model
COPY --from=models /model /model
COPY --from=packages /app/.venv /app/.venv
COPY apps/speech/server.py apps/speech/voices.py ./
USER 65534:65534
EXPOSE 4175
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:4175/health', timeout=4)"]
CMD ["python", "server.py"]
