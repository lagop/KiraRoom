FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng libsndfile1 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir onnxruntime numpy scipy soundfile tqdm piper-tts onnx
RUN pip install --no-cache-dir --no-deps openwakeword && pip install --no-cache-dir requests
WORKDIR /w
