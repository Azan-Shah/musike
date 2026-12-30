FROM gradle:8.10.2-jdk17 AS gradle
FROM eclipse-temurin:17-jdk-jammy AS jdk
FROM node:22-bookworm-slim
COPY --from=gradle /opt/gradle /opt/gradle
COPY --from=jdk /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk ANDROID_HOME=/opt/android
ENV PATH=/opt/java/openjdk/bin:/opt/gradle/bin:/opt/android/cmdline-tools/latest/bin:/opt/android/build-tools/35.0.0:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates unzip libstdc++6 zlib1g libgcc-s1 libfontconfig1 && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@10.14.0 \
 && mkdir -p /opt/android/cmdline-tools \
 && curl -fSL --retry 4 https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -o /tmp/sdk.zip \
 && echo '2d2d50857e4eb553af5a6dc3ad507a17adf43d115264b1afc116f95c92e5e258  /tmp/sdk.zip' | sha256sum -c - \
 && unzip -q /tmp/sdk.zip -d /tmp && mv /tmp/cmdline-tools /opt/android/cmdline-tools/latest && rm /tmp/sdk.zip \
 && (yes | sdkmanager --licenses >/dev/null) \
 && sdkmanager 'platforms;android-35' 'build-tools;35.0.0' 'platform-tools' \
 && test -s /opt/android/platforms/android-35/android.jar && apksigner version && gradle --version
ENV HOME=/tmp/home GRADLE_USER_HOME=/cache/gradle CI=true JAVA_TOOL_OPTIONS=-Duser.home=/tmp/home
WORKDIR /tmp
