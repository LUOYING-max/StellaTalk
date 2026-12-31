package com.stellatalk.backend.release;

import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.config.ReleaseProperties;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Public, unauthenticated release metadata for client update checks. */
@RestController
@RequestMapping("/api/v1/version")
public class VersionController {
    private final ReleaseProperties release;

    public VersionController(ReleaseProperties release) {
        this.release = release;
    }

    @GetMapping
    public ApiEnvelope<ReleaseInfo> version() {
        return new ApiEnvelope<>(new ReleaseInfo(
                "stellatalk",
                release.version(),
                release.apiVersion(),
                release.clientMinVersion(),
                release.clientLatestVersion(),
                release.androidDownloadUrl(),
                release.releaseNotesUrl(),
                release.channel(),
                release.releaseNotes()));
    }

    public record ReleaseInfo(
            String name,
            String version,
            String apiVersion,
            String clientMinVersion,
            String clientLatestVersion,
            String androidDownloadUrl,
            String releaseNotesUrl,
            String channel,
            String releaseNotes) {
    }
}
