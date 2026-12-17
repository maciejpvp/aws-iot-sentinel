FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal@sha256:25794959aab7b0b78fc72e6d4efc8231edb514e90b776be67dd693d2f7ecbd84
ARG VERSION=1.0.1296
RUN arch=$(rpm --eval '%{_arch}') \
    && curl -fsSL "https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/aws-emulator-${VERSION}-1-${arch}.rpm" -o /tmp/emulator.rpm \
    && rpm -i /tmp/emulator.rpm && rm /tmp/emulator.rpm \
    && mkdir -p /home/emulator && chown 1000 /home/emulator
USER 1000
ENV HOME=/home/emulator EMULATOR_BIND_ADDRESS=0.0.0.0 EMULATOR_TELEMETRY=off
ENTRYPOINT ["aws-emulator"]
