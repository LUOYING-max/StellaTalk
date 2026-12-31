package com.stellatalk.backend.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.auth")
public record AuthProperties(
        String codePepper,
        Duration sessionTtl,
        Duration verificationTtl,
        Duration verificationResendCooldown,
        int verificationMaxPerHour,
        int verificationMaxAttempts) {
}
