FROM ollama/ollama:latest

ENV OLLAMA_MODELS=/models

# Bake the model into the image so service restarts don't re-download it.
RUN set -eu; \
    ollama serve & \
    pid=$!; \
    trap 'kill "$pid" 2>/dev/null || true' EXIT; \
    for i in $(seq 1 60); do \
        ollama list >/dev/null 2>&1 && break; \
        sleep 1; \
    done; \
    ollama pull xagi/qwen3-embedding:0.6b-q4_k_m

ENV OLLAMA_HOST=0.0.0.0:11434 \
    OLLAMA_KEEP_ALIVE=-1 \
    OLLAMA_NUM_PARALLEL=1 \
    OLLAMA_MAX_LOADED_MODELS=1 \
    OLLAMA_CONTEXT_LENGTH=512

EXPOSE 11434

ENTRYPOINT ["ollama"]
CMD ["serve"]
