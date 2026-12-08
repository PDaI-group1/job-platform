FROM public.ecr.aws/docker/library/postgres:16-alpine

COPY migrations/ /migrations/
COPY infra/docker/migrate.sh /usr/local/bin/migrate.sh

USER postgres

ENTRYPOINT ["/bin/sh", "/usr/local/bin/migrate.sh"]
