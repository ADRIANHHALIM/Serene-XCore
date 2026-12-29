FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends rclone ca-certificates && rm -rf /var/lib/apt/lists/*
COPY worker.py /worker.py
USER 1000:1000
ENTRYPOINT ["python", "-B", "/worker.py"]
