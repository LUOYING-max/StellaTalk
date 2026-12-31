package com.stellatalk.backend.config;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;

/** Super administrator access is configured by immutable account IDs, never by a client role. */
@ConfigurationProperties(prefix = "app.admin")
public record AdminProperties(Set<String> userIds, String accessKeyHash) {
    @ConstructorBinding
    public AdminProperties {
        userIds = userIds == null ? Set.of() : userIds.stream()
                .flatMap(value -> Arrays.stream(value.split(",")))
                .map(String::trim).filter(value -> !value.isEmpty()).collect(Collectors.toUnmodifiableSet());
        accessKeyHash = accessKeyHash == null ? "" : accessKeyHash.trim();
    }

    public AdminProperties(Set<String> userIds) { this(userIds, ""); }

    public boolean isAdministrator(String userId) {
        return userId != null && userIds.contains(userId);
    }
}
