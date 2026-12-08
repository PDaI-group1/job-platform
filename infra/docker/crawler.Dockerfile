FROM public.ecr.aws/docker/library/python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
RUN useradd --create-home --uid 1000 app

COPY crawler/requirements.txt crawler/requirements.txt
RUN pip install -r crawler/requirements.txt

COPY crawler/ crawler/
USER app

ENTRYPOINT ["python", "-m", "crawler"]
CMD ["run", "all", "--max-pages", "30"]
