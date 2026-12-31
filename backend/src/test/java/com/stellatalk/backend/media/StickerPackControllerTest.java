package com.stellatalk.backend.media;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.admin.AdminGrantService;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import jakarta.servlet.http.HttpServletRequestWrapper;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest({StickerPackController.class, StickerPackPublicController.class})
@Import({SecurityConfig.class, StickerPackControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = {"app.cors.allowed-origins=https://localhost"})
class StickerPackControllerTest {
    static final String ID = "11111111-2222-4333-8444-555555555555", ITEM = "22222222-3333-4444-8555-666666666666";
    static final String KEY = "sticker-pack-administrator-test-key", BEARER = "Bearer " + "a".repeat(64), HASH = "b".repeat(64);
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired AdminGrantService grants;
    @MockitoBean StickerPackService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;
    @TestConfiguration static class TimeConfiguration { @Bean Clock clock() { return Clock.systemUTC(); } }
    @BeforeEach void setup() { when(access.accessFor("admin")).thenReturn(new AdminAccessService.Access("admin", new BCryptPasswordEncoder(4).encode(KEY), "v1")); }
    RequestPostProcessor administrator() {
        String grant = grants.unlock("admin", BEARER, KEY).grantToken();
        return request -> { request.addHeader("Authorization", BEARER); request.addHeader("X-Admin-Grant", grant);
            return authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"), null, List.of())).postProcessRequest(request); };
    }
    StickerPackModels.Detail detail() { return new StickerPackModels.Detail(new StickerPackModels.Summary(ID, "表情包", "说明", "draft", 2, 0, 0, null, Instant.now(), Instant.now()), List.of()); }

    @Test void everyAdministratorPathRequiresTheSeparateAccountBoundGrant() throws Exception {
        for (String suffix : List.of("", "/" + ID, "/" + ID + "/items/" + ITEM + "/content")) {
            String path = "/api/v1/admin/sticker-packs" + suffix;
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"), null, List.of())))).andExpect(status().isForbidden());
            mvc.perform(get(path).with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("ordinary"), null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN")))))).andExpect(status().isForbidden());
        }
        mvc.perform(post("/api/v1/admin/sticker-packs").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/admin/sticker-packs/" + ID + "?revision=2")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void authorizedListAndMutationsUseCommonEnvelopeNoStorePrincipalAndExpectedRevision() throws Exception {
        when(service.list("猫", "draft", 0, 24)).thenReturn(new StickerPackModels.Page(List.of(detail().pack()), 1, 0, 24));
        mvc.perform(get("/api/v1/admin/sticker-packs?q=猫&status=draft").with(administrator())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(jsonPath("$.data.items[0].revision").value(2));
        when(service.create(eq("admin"), any())).thenReturn(detail());
        mvc.perform(post("/api/v1/admin/sticker-packs?actor=intruder").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"表情包\",\"description\":\"说明\"}")).andExpect(status().isCreated()).andExpect(jsonPath("$.data.pack.id").value(ID));
        mvc.perform(put("/api/v1/admin/sticker-packs/" + ID).with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"新包\",\"description\":\"\",\"revision\":2}")).andExpect(status().isOk());
        verify(service).update(eq("admin"), eq(ID), argThat(input -> input.revision() == 2));
        mvc.perform(post("/api/v1/admin/sticker-packs/" + ID + "/items").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientId\":\"" + ITEM + "\",\"name\":\"开心\",\"tags\":[],\"dataUrl\":\"data:image/png;base64,AA==\",\"revision\":3}")).andExpect(status().isOk());
        verify(service).add(eq("admin"), eq(ID), argThat(input -> input.revision() == 3 && input.clientId().equals(ITEM)));
        mvc.perform(delete("/api/v1/admin/sticker-packs/" + ID + "/items/" + ITEM + "?revision=4").with(administrator())).andExpect(status().isOk());
        verify(service).remove("admin", ID, ITEM, 4L);
        mvc.perform(post("/api/v1/admin/sticker-packs/" + ID + "/publish").with(administrator()).contentType(MediaType.APPLICATION_JSON).content("{\"revision\":5}")).andExpect(status().isOk());
        verify(service).publish("admin", ID, 5L);
        mvc.perform(post("/api/v1/admin/sticker-packs/" + ID + "/withdraw").with(administrator()).contentType(MediaType.APPLICATION_JSON).content("{\"revision\":6}")).andExpect(status().isOk());
        verify(service).withdraw("admin", ID, 6L);
        mvc.perform(delete("/api/v1/admin/sticker-packs/" + ID + "?revision=7").with(administrator())).andExpect(status().isNoContent()); verify(service).delete("admin", ID, 7L);
    }

    @Test void previewIsPrivateAndParameterErrorsAreControlled() throws Exception {
        when(service.content(ID, ITEM)).thenReturn(new AdminMediaModels.Content(new byte[] {1, 2}, "image/png", HASH));
        mvc.perform(get("/api/v1/admin/sticker-packs/" + ID + "/items/" + ITEM + "/content").with(administrator())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(jsonPath("$.data.dataUrl").value("data:image/png;base64,AQI="));
        mvc.perform(get("/api/v1/admin/sticker-packs?page=no").with(administrator())).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        mvc.perform(delete("/api/v1/admin/sticker-packs/" + ID).with(administrator())).andExpect(status().isBadRequest());
    }

    @Test void publicCatalogAndImmutableImagesSupportAnonymousCorsAndHead() throws Exception {
        when(service.manifest()).thenReturn(mapper.createObjectNode().put("version", 1).set("packs", mapper.createArrayNode()));
        mvc.perform(get("/media-packs/sticker-packs/manifest.json").header("Origin", "https://localhost")).andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "*")).andExpect(header().string("Cache-Control", "no-cache"))
                .andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.data").doesNotExist());
        when(service.publicContent(ID, HASH + ".png")).thenReturn(new AdminMediaModels.Content(new byte[] {1, 2}, "image/png", HASH));
        String path = "/media-packs/sticker-packs/" + ID + "/items/" + HASH + ".png";
        mvc.perform(get(path)).andExpect(status().isOk()).andExpect(content().bytes(new byte[] {1, 2})).andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "max-age=31536000, public, immutable"));
        mvc.perform(head(path)).andExpect(status().isOk()).andExpect(header().string("Content-Length", "2"));
    }

    @Test void specializedLimitAllowsOneImageJsonButBoundsFixedAndChunkedBodies() throws Exception {
        when(service.add(eq("admin"), eq(ID), any())).thenReturn(detail());
        mvc.perform(post("/api/v1/admin/sticker-packs/" + ID + "/items").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"dataUrl\":\"" + "A".repeat(700_000) + "\"}")).andExpect(status().isOk());
        mvc.perform(post("/api/v1/admin/sticker-packs/" + ID + "/items").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content(" ".repeat(StickerPackRequestLimitFilter.MAX_BYTES + 1))).andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("STICKER_TOO_LARGE"));
        var request = new MockHttpServletRequest("POST", "/api/v1/admin/sticker-packs/" + ID + "/items"); request.setContent(new byte[StickerPackRequestLimitFilter.MAX_BYTES + 1]);
        var response = new MockHttpServletResponse(); var reached = new AtomicBoolean();
        new StickerPackRequestLimitFilter(mapper).doFilter(new HttpServletRequestWrapper(request) {
            @Override public int getContentLength() { return -1; }
            @Override public long getContentLengthLong() { return -1; }
        }, response, (req, res) -> reached.set(true));
        assertEquals(413, response.getStatus()); assertFalse(reached.get());
        assertTrue(new AdminMediaRequestLimitFilter(mapper).shouldNotFilter(request));
        var ordinary = new MockHttpServletRequest("POST", "/api/v1/admin/media"); ordinary.setContent(new byte[AdminMediaRequestLimitFilter.MAX_BYTES + 1]);
        var ordinaryResponse = new MockHttpServletResponse(); new AdminMediaRequestLimitFilter(mapper).doFilter(ordinary, ordinaryResponse, (req, res) -> fail("ordinary limit changed"));
        assertEquals(413, ordinaryResponse.getStatus());
    }
}
