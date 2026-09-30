FROM docker:28.5.1-cli AS docker
FROM ghcr.io/actions/actions-runner:2.337.0
USER root
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
RUN cp -a /home/runner /opt/runner-template
COPY runner.sh /usr/local/bin/hsulab-runner
ENV RUNNER_ALLOW_RUNASROOT=1
ENTRYPOINT ["/usr/local/bin/hsulab-runner"]
