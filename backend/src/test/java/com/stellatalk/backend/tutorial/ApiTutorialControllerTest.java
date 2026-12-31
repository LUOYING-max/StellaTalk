package com.stellatalk.backend.tutorial;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import com.stellatalk.backend.admin.*;
import com.stellatalk.backend.auth.*;
import com.stellatalk.backend.config.*;
import java.nio.file.*;
import java.time.*;
import java.util.List;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest(ApiTutorialController.class)
@Import({SecurityConfig.class,ApiTutorialControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties="app.cors.allowed-origins=https://localhost")
class ApiTutorialControllerTest {
    @Autowired MockMvc mvc;
    @Autowired AdminGrantService grants;
    @MockitoBean ApiTutorialService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;
    @TempDir Path directory;
    @TestConfiguration static class TimeConfiguration { @Bean Clock clock(){return Clock.systemUTC();} }
    @BeforeEach void setup(){when(access.accessFor("admin")).thenReturn(new AdminAccessService.Access("admin",new BCryptPasswordEncoder(4).encode("tutorial-key"),"v1"));}
    RequestPostProcessor admin(){String bearer="Bearer "+"a".repeat(64);String grant=grants.unlock("admin",bearer,"tutorial-key").grantToken();
        return request->{request.addHeader("Authorization",bearer);request.addHeader("X-Admin-Grant",grant);
            return authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"),null,List.of())).postProcessRequest(request);};}
    ApiTutorialService.Tutorial item(){return new ApiTutorialService.Tutorial("deepseek",2,"配置教程","创建密钥",true,"/tutorial-videos/550e8400-e29b-41d4-a716-446655440000.mp4","video/mp4",32,Instant.now());}
    @Test void anonymousUsersCanReadOnlyPublishedMetadataAndCannotManageTutorials() throws Exception {
        mvc.perform(get("/api/v1/tutorials/api-configuration")).andExpect(status().isOk()).andExpect(content().json("{\"data\":null}"));
        mvc.perform(get("/api/v1/admin/tutorials/api-configuration")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/admin/tutorials/api-configuration/video?revision=1").contentType("video/mp4").content(ApiTutorialServiceTest.mp4())).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/admin/tutorials/api-configuration").with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"),null,List.of())))
                .contentType("application/json").content("{}")).andExpect(status().isForbidden());
        verify(service).published();verifyNoMoreInteractions(service);
    }
    @Test void administratorsUploadBinaryVideoUsingThePrincipalAndARevision() throws Exception {
        when(service.upload(eq("admin"),eq(1L),eq("video/mp4"),eq(32L),any())).thenReturn(item());
        mvc.perform(put("/api/v1/admin/tutorials/api-configuration/video?revision=1&actor=other").with(admin()).contentType("video/mp4").content(ApiTutorialServiceTest.mp4()))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.data.title").value("配置教程"));
        when(service.save(eq("admin"),any())).thenReturn(item());
        mvc.perform(put("/api/v1/admin/tutorials/api-configuration").with(admin()).contentType("application/json")
                .content("{\"revision\":2,\"title\":\"配置教程\",\"description\":\"创建密钥\",\"enabled\":true}"))
                .andExpect(status().isOk());
        mvc.perform(put("/api/v1/admin/tutorials/api-configuration/video?revision=invalid").with(admin()).contentType("video/mp4").content(new byte[0]))
                .andExpect(status().isBadRequest());
    }
    @Test void videosSupportAnonymousByteRangesHeadAndCrossOriginSeeking() throws Exception {
        String filename="550e8400-e29b-41d4-a716-446655440000.mp4";Path file=directory.resolve(filename);Files.write(file,ApiTutorialServiceTest.mp4());
        when(service.video(filename)).thenReturn(new ApiTutorialService.Video(file,"video/mp4",32,filename));
        mvc.perform(get("/tutorial-videos/"+filename).header("Origin","https://localhost").header("Range","bytes=4-11"))
                .andExpect(status().isPartialContent()).andExpect(header().string("Content-Range","bytes 4-11/32"))
                .andExpect(header().string("Access-Control-Allow-Origin","*")).andExpect(header().string("X-Content-Type-Options","nosniff"))
                .andExpect(content().bytes("ftypisom".getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
        mvc.perform(head("/tutorial-videos/"+filename)).andExpect(status().isOk()).andExpect(header().string("Content-Length","32")).andExpect(content().string(""));
        mvc.perform(get("/tutorial-videos/"+filename).header("Range","bytes=99-100")).andExpect(status().isRequestedRangeNotSatisfiable());
    }
    @Test void providerEndpointsPublishOnlyMetadataAndRequireAdminGrantForEveryMutation() throws Exception {
        String path = "/api/v1/admin/tutorials/api-configuration/providers/deepseek";
        when(service.publishedProviders()).thenReturn(List.of(item()));
        mvc.perform(get("/api/v1/tutorials/api-configuration/providers")).andExpect(status().isOk()).andExpect(jsonPath("$.data[0].providerId").value("deepseek"));
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(delete(path + "/video?revision=2")).andExpect(status().isUnauthorized());
        mvc.perform(delete(path + "/video?revision=2").with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"),null,List.of())))).andExpect(status().isForbidden());
        when(service.admin("deepseek")).thenReturn(item());
        mvc.perform(get(path).with(admin())).andExpect(status().isOk());
        when(service.upload(eq("admin"),eq("deepseek"),eq(1L),eq("video/mp4"),eq(32L),any())).thenReturn(item());
        mvc.perform(put(path + "/video?revision=1").with(admin()).contentType("video/mp4").content(ApiTutorialServiceTest.mp4())).andExpect(status().isOk());
        when(service.save(eq("admin"),eq("deepseek"),any())).thenReturn(item());
        mvc.perform(put(path).with(admin()).contentType("application/json").content("{\"revision\":2,\"title\":\"配置教程\",\"description\":\"\",\"enabled\":true}")).andExpect(status().isOk());
        when(service.delete("admin", "deepseek", 2L)).thenReturn(item());
        mvc.perform(delete(path + "/video?revision=2&actor=other").with(admin())).andExpect(status().isOk());
        verify(service).delete("admin", "deepseek", 2L);
        mvc.perform(delete(path + "/video?revision=invalid").with(admin())).andExpect(status().isBadRequest());
    }
}
