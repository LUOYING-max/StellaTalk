package com.stellatalk.backend.config;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.admin.AdminAccessService;
import java.time.Clock;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.RestController;

@WebMvcTest(MediaPacksConfigTest.EmptyController.class)
@Import({SecurityConfig.class, MediaPacksConfig.class, MediaPacksConfigTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = {
    "app.cors.allowed-origins=https://localhost",
    "app.media-packs.directory=src/test/resources/media-packs-fixture"
})
class MediaPacksConfigTest {
    @Autowired MockMvc mvc;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService administrators;
    @RestController static class EmptyController { }
    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    @Test void publicManifestIsAvailableToNativeClientsWithoutSessionCookies() throws Exception {
        mvc.perform(get("/media-packs/manifest.json").header("Origin", "https://localhost"))
                .andExpect(status().isOk()).andExpect(content().contentTypeCompatibleWith("application/json"))
                .andExpect(header().string("Access-Control-Allow-Origin", "*"))
                .andExpect(header().string("Cache-Control", "max-age=3600, public"))
                .andExpect(jsonPath("$.version").value(1));
        mvc.perform(head("/media-packs/manifest.json")).andExpect(status().isOk());
    }

    @Test void publicPackAccessDoesNotExposeWritesPrivateVaultOrOtherServerFiles() throws Exception {
        mvc.perform(get("/media-packs/missing.webp")).andExpect(status().isNotFound());
        mvc.perform(get("/media-packs/../application.yml")).andExpect(status().is4xxClientError());
        mvc.perform(post("/media-packs/manifest.json")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me/vault")).andExpect(status().isUnauthorized());
    }
}
