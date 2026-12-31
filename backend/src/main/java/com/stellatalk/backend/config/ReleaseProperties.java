package com.stellatalk.backend.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Public release metadata used by the client update check. Point
 * CLIENT_LATEST_VERSION and ANDROID_DOWNLOAD_URL at the newest published build
 * when a release goes live.
 */
@ConfigurationProperties(prefix = "app.release")
public record ReleaseProperties(
        String version,
        String apiVersion,
        String clientMinVersion,
        String clientLatestVersion,
        String androidDownloadUrl,
        String releaseNotesUrl,
        String channel,
        String releaseNotes) {
    public ReleaseProperties {
        version = value(version, "0.0.0");
        apiVersion = value(apiVersion, "v1");
        clientMinVersion = value(clientMinVersion, "1.0.0");
        clientLatestVersion = value(clientLatestVersion, version);
        androidDownloadUrl = value(androidDownloadUrl, "");
        releaseNotesUrl = value(releaseNotesUrl, "");
        channel = value(channel, "stable");
        releaseNotes = value(releaseNotes, "");
    }

    private static String value(String candidate, String fallback) {
        return candidate == null || candidate.isBlank() ? fallback : candidate;
    }
}
