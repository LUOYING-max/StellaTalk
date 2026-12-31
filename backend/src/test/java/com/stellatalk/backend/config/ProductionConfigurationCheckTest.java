package com.stellatalk.backend.config;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class ProductionConfigurationCheckTest {
    private static final AuthProperties AUTH = new AuthProperties(
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            Duration.ofDays(30),
            Duration.ofMinutes(10),
            Duration.ofMinutes(1),
            5,
            5);

    @Test
    void acceptsPublicOriginAlongsideCapacitorOrigins() {
        assertDoesNotThrow(() -> check("https://www.example.org,https://localhost"));
        assertDoesNotThrow(() -> check("https://www.example.org,capacitor://localhost"));
        assertDoesNotThrow(() -> check("https://www.example.org,https://localhost,capacitor://localhost"));
    }

    @Test
    void rejectsDevelopmentLocalhostOrigin() {
        assertThrows(
                IllegalStateException.class,
                () -> check("https://www.example.org,http://localhost:4173"));
        assertThrows(
                IllegalStateException.class,
                () -> check("https://www.example.org,capacitor://localhost:4173"));
    }

    @Test
    void rejectsLoopbackIpOrigin() {
        assertThrows(
                IllegalStateException.class,
                () -> check("https://www.example.org,http://127.0.0.1:4173"));
    }

    @Test
    void requiresAtLeastOnePublicOrigin() {
        assertThrows(IllegalStateException.class, () -> check("https://localhost"));
        assertThrows(IllegalStateException.class, () -> check("https://localhost,capacitor://localhost"));
        assertThrows(IllegalStateException.class, () -> check(""));
    }

    private static void check(String origins) {
        MockEnvironment environment = new MockEnvironment();
        environment.setProperty("spring.datasource.username", "prod_user");
        environment.setProperty("spring.datasource.password", "prod-password");
        environment.setProperty("app.mail.mode", "smtp");
        environment.setProperty("spring.mail.host", "smtp.qq.com");
        environment.setProperty("app.mail.from", "no-reply@example.com");
        environment.setProperty("spring.mail.username", "user@example.com");
        environment.setProperty("spring.mail.password", "secret");
        environment.setProperty("spring.mail.properties.mail.smtp.auth", "true");
        environment.setProperty("spring.mail.properties.mail.smtp.starttls.enable", "true");
        environment.setProperty("app.cors.allowed-origins", origins);
        new ProductionConfigurationCheck(AUTH, environment).validateSecrets();
    }
}
