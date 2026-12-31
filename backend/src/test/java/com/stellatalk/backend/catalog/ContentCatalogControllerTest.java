package com.stellatalk.backend.catalog;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.admin.AdminGrantService;
import com.stellatalk.backend.auth.*;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import java.time.Clock;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest({AdminContentCatalogController.class, PublicContentCatalogController.class})
@Import({SecurityConfig.class, ContentCatalogControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = {"app.cors.allowed-origins=https://localhost"})
class ContentCatalogControllerTest {
    static final String KEY = "test-catalog-administrator-key", BEARER = "Bearer " + "b".repeat(64);
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired AdminGrantService grants;
    @MockitoBean ContentCatalogService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;
    @TestConfiguration static class TimeConfiguration { @Bean Clock clock() { return Clock.systemUTC(); } }
    @BeforeEach void setup() { when(access.accessFor("admin")).thenReturn(new AdminAccessService.Access("admin", new BCryptPasswordEncoder(4).encode(KEY), "v1")); }
    RequestPostProcessor admin() {
        String grant = grants.unlock("admin", BEARER, KEY).grantToken();
        return request -> { request.addHeader("Authorization", BEARER); request.addHeader("X-Admin-Grant", grant); return authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"), null, List.of())).postProcessRequest(request); };
    }
    @Test void allManagementRoutesRequireAuthenticationAndIndependentGrant() throws Exception {
        for (String kind : List.of("personalities", "themes")) {
            mvc.perform(get("/api/v1/admin/catalog/" + kind)).andExpect(status().isUnauthorized());
            mvc.perform(get("/api/v1/admin/catalog/" + kind).with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"), null, List.of())))).andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/admin/catalog/" + kind).contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
            mvc.perform(put("/api/v1/admin/catalog/" + kind + "/test").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
            mvc.perform(delete("/api/v1/admin/catalog/" + kind + "/test?revision=1")).andExpect(status().isUnauthorized());
        }
        verifyNoInteractions(service);
    }
    @Test void authorizedMutationsUsePrincipalAndExpectedRevision() throws Exception {
        mvc.perform(put("/api/v1/admin/catalog/personalities/youyou?actor=intruder").with(admin()).contentType(MediaType.APPLICATION_JSON).content("{\"payload\":{\"id\":\"youyou\"},\"revision\":4}")).andExpect(status().isOk());
        verify(service).update(eq("admin"), eq("personalities"), eq("youyou"), argThat(body -> body.revision() == 4 && body.payload().path("id").asText().equals("youyou")));
        mvc.perform(post("/api/v1/admin/catalog/themes/new-theme/publish").with(admin()).contentType(MediaType.APPLICATION_JSON).content("{\"revision\":2}")).andExpect(status().isOk());
        verify(service).transition("admin", "themes", "new-theme", "publish", 2L);
        mvc.perform(delete("/api/v1/admin/catalog/themes/new-theme?revision=3").with(admin())).andExpect(status().isNoContent());
        verify(service).transition("admin", "themes", "new-theme", "delete", 3L);
        mvc.perform(delete("/api/v1/admin/catalog/themes/new-theme?revision=no").with(admin())).andExpect(status().isBadRequest());
    }
    @Test void publicCatalogIsAnonymousCorsEnabledAndNeverCachedAsImmutable() throws Exception {
        when(service.manifest("themes")).thenReturn(mapper.createObjectNode().put("version", 1).set("items", mapper.createArrayNode()));
        mvc.perform(get("/media-packs/catalog/themes/manifest.json").header("Origin", "https://localhost"))
                .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", "*"))
                .andExpect(header().string("Cache-Control", "no-cache")).andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(head("/media-packs/catalog/themes/manifest.json")).andExpect(status().isOk());
    }
    @Test void oversizedCatalogRequestsAreRejectedBeforeParsing() throws Exception {
        mvc.perform(post("/api/v1/admin/catalog/themes").with(admin()).contentType(MediaType.APPLICATION_JSON).content(" ".repeat(512 * 1024 + 1)))
                .andExpect(status().isPayloadTooLarge());
        verifyNoInteractions(service);
    }
}
