FROM public.ecr.aws/docker/library/python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
RUN useradd --create-home --uid 1000 app

COPY matching/requirements-batch.txt matching/requirements-batch.txt
RUN pip install -r matching/requirements-batch.txt

COPY matching/__init__.py matching/llm.py matching/schemas.py matching/extract.py matching/enrich_jobs.py matching/
USER app

ENTRYPOINT ["python", "-m", "matching.enrich_jobs"]
CMD ["--limit", "15"]
