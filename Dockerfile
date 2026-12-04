FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NRW_HOST=0.0.0.0 \
    NRW_PORT=8080

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt || true

COPY . .

RUN python3 scripts/generate_baseline.py && python3 scripts/train_and_validate.py

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=2)"

CMD ["python3", "-m", "backend.server"]
