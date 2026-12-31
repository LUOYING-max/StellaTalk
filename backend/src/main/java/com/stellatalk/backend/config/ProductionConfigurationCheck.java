package com.stellatalk.backend.config;

import jakarta.annotation.PostConstruct;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.core.env.Environment;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("prod")
public class ProductionConfigurationCheck {
    // Capacitor Android and iOS serve the bundled app from these fixed WebView origins.
    private static final Set<String> APP_LOCAL_ORIGINS = Set.of("https://localhost", "capacitor://localhost");

    private final AuthProperties authProperties;
    private final Environment environment;

    public ProductionConfigurationCheck(AuthProperties authProperties, Environment environment) {
        this.authProperties = authProperties;
        this.environment = environment;
    }

    @PostConstruct
    void validateSecrets() {
        String pepper = authProperties.codePepper();
        if (pepper == null || pepper.getBytes(java.nio.charset.StandardCharsets.UTF_8).length < 32
                || pepper.startsWith("local-only-")) {
            throw new IllegalStateException("Production requires a private AUTH_CODE_PEPPER of at least 32 bytes");
        }
        requireConfigured("spring.datasource.username", "stellatalk");
        requireConfigured("spring.datasource.password", "stellatalk-dev-only");
        if (!"smtp".equals(environment.getProperty("app.mail.mode"))) {
            throw new IllegalStateException("Production requires MAIL_MODE=smtp");
        }
        String smtpHost = environment.getProperty("spring.mail.host", "");
        if (smtpHost.isBlank() || smtpHost.equalsIgnoreCase("localhost")) {
            throw new IllegalStateException("Production requires an external SMTP_HOST");
        }
        String from = environment.getProperty("app.mail.from", "");
        if (from.isBlank() || from.endsWith(".local")) {
            throw new IllegalStateException("Production requires a real MAIL_FROM address");
        }
        if (environment.getProperty("spring.mail.username", "").isBlank()
                || environment.getProperty("spring.mail.password", "").isBlank()) {
            throw new IllegalStateException("Production requires SMTP_USERNAME and SMTP_PASSWORD");
        }
        if (!environment.getProperty("spring.mail.properties.mail.smtp.auth", Boolean.class, false)
                || !environment.getProperty("spring.mail.properties.mail.smtp.starttls.enable", Boolean.class, false)) {
            throw new IllegalStateException("Production SMTP requires authentication and STARTTLS");
        }
        String allowedOrigins = environment.getProperty("app.cors.allowed-origins", "");
        List<String> origins =
                Arrays.stream(allowedOrigins.split(",")).map(String::trim).filter(origin -> !origin.isEmpty()).toList();
        boolean hasPublicOrigin = origins.stream().anyMatch(origin -> !isLocalOrigin(origin));
        boolean hasUnsupportedLocalOrigin = origins.stream()
                .anyMatch(origin -> isLocalOrigin(origin) && !APP_LOCAL_ORIGINS.contains(origin));
        if (!hasPublicOrigin || hasUnsupportedLocalOrigin) {
            throw new IllegalStateException("Production requires explicit CORS_ALLOWED_ORIGINS");
        }
    }

    private static boolean isLocalOrigin(String origin) {
        String normalized = origin.toLowerCase(Locale.ROOT);
        return normalized.contains("//localhost") || normalized.contains("//127.0.0.1") || normalized.contains("//[::1]");
    }

    private void requireConfigured(String property, String developmentValue) {
        String value = environment.getProperty(property, "");
        if (value.isBlank() || value.equals(developmentValue)) {
            throw new IllegalStateException("Production requires a private " + property);
        }
    }
}
