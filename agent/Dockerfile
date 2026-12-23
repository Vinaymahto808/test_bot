# Neha's LiveKit agent. LiveKit Cloud builds this when you run `lk agent create` / `lk agent deploy` in this folder.
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8
RUN apt-get update && apt-get install -y --no-install-recommends gcc g++ && rm -rf /var/lib/apt/lists/*
RUN useradd -m app
WORKDIR /home/app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY neha_agent.py .
USER app
# model files (voice activity, noise cancelling) baked into the image, so a call does not wait for a download
RUN python neha_agent.py download-files
CMD ["python", "neha_agent.py", "start"]
