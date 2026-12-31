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
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import jakarta.servlet.http.HttpServletRequestWrapper;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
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

@WebMvcTest({AdminMediaController.class,PublicMediaController.class,BuiltinMediaController.class,PublicBuiltinMediaController.class,AdminPetController.class,PublicPetController.class})
@Import({SecurityConfig.class,AdminMediaControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties={"app.cors.allowed-origins=https://localhost"})
class AdminMediaControllerTest {
    private static final String ID="34d33eb5-0ba8-4c63-8678-07998ca7a72e";
    private static final String KEY="administrator-media-test-key";
    private static final String BEARER="Bearer "+"a".repeat(64);
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired AdminGrantService grants;
    @MockitoBean AdminMediaService service;
    @MockitoBean BuiltinMediaService builtins;
    @MockitoBean AdminPetService pets;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;

    @TestConfiguration static class TimeConfiguration{@Bean Clock clock(){return Clock.systemUTC();}}
    @BeforeEach void setup(){when(access.accessFor("admin")).thenReturn(new AdminAccessService.Access("admin",new BCryptPasswordEncoder(4).encode(KEY),"v1"));}
    private RequestPostProcessor administrator(){
        String grant=grants.unlock("admin",BEARER,KEY).grantToken();
        return request->{request.addHeader("Authorization",BEARER);request.addHeader("X-Admin-Grant",grant);
            return authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"),null,List.of())).postProcessRequest(request);};
    }
    private AdminMediaModels.Item item(){return new AdminMediaModels.Item(ID,"character-dusk-star","image","聚会","日常",List.of("开心"),"draft",1,"image/png",16,2,3,"0".repeat(64),Instant.now(),Instant.now(),null);}

    @Test void administratorEndpointsRequireBothAuthenticatedIdentityAndSeparateGrant()throws Exception{
        for(String path:List.of("","/packs","/"+ID,"/"+ID+"/content")){
            mvc.perform(get("/api/v1/admin/media"+path)).andExpect(status().isUnauthorized());
            mvc.perform(get("/api/v1/admin/media"+path).with(authentication(new UsernamePasswordAuthenticationToken(
                    new UserPrincipal("ordinary"),null,List.of(new SimpleGrantedAuthority("ROLE_ADMIN")))))).andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/admin/media"+path).with(authentication(new UsernamePasswordAuthenticationToken(
                    new UserPrincipal("admin"),null,List.of())))).andExpect(status().isForbidden());
        }
        mvc.perform(post("/api/v1/admin/media").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/admin/media/"+ID+"?revision=1")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void builtinAndPetEndpointsReuseServerSideAdministratorGrant()throws Exception{
        for(String path:List.of("/api/v1/admin/media/builtins","/api/v1/admin/pets")){
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("ordinary"),null,List.of(new SimpleGrantedAuthority("ROLE_ADMIN")))))).andExpect(status().isForbidden());
            mvc.perform(get(path).with(authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal("admin"),null,List.of())))).andExpect(status().isForbidden());
        }
        mvc.perform(put("/api/v1/admin/media/builtins/character-dusk-star/image-1").contentType(MediaType.APPLICATION_JSON).content("{}" )).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/pets").contentType(MediaType.APPLICATION_JSON).content("{}" )).andExpect(status().isUnauthorized());
        verifyNoInteractions(builtins,pets);
    }
    @Test void petPublicCatalogAndImageAreAnonymousAndVersioned()throws Exception{
        when(pets.manifest(false)).thenReturn(mapper.createObjectNode().put("version",1).set("items",mapper.createArrayNode()));
        mvc.perform(get("/media-packs/pets/manifest.json").header("Origin","https://localhost")).andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin","*")).andExpect(jsonPath("$.version").value(1));
        when(pets.publicContent(ID,"a".repeat(64))).thenReturn(new AdminMediaModels.Content(new byte[]{1,2},"image/png","a".repeat(64)));
        mvc.perform(get("/media-packs/pets/"+ID+"/image?v="+"a".repeat(64))).andExpect(status().isOk()).andExpect(content().contentType("image/png")).andExpect(content().bytes(new byte[]{1,2}));
        mvc.perform(head("/media-packs/pets/"+ID+"/image?v="+"a".repeat(64))).andExpect(status().isOk()).andExpect(header().string("Content-Length","2"));
    }
    @Test void publicPetAtlasCapabilityIsExplicitAndLegacyRequestsOnlyReceiveSingleImages()throws Exception{
        var legacy=mapper.createObjectNode().put("version",1);
        legacy.putArray("items").addObject().put("id","single-pet").put("layout","single");
        legacy.putArray("builtins").addObject().put("id","character-dusk-star").put("name","新名字").put("layout","atlas").put("revision",1);
        var capable=legacy.deepCopy();
        capable.withArray("items").addObject().put("id","atlas-pet").put("layout","atlas");
        when(pets.manifest(false)).thenReturn(legacy);
        when(pets.manifest(true)).thenReturn(capable);
        mvc.perform(get("/media-packs/pets/manifest.json")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control","no-cache")).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].layout").value("single")).andExpect(jsonPath("$.builtins[0].name").value("新名字"));
        mvc.perform(get("/media-packs/pets/manifest.json?includeAtlas=false")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.builtins[0].id").value("character-dusk-star"));
        mvc.perform(get("/media-packs/pets/manifest.json?includeAtlas=true")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2)).andExpect(jsonPath("$.items[1].layout").value("atlas"))
                .andExpect(jsonPath("$.builtins[0].id").value("character-dusk-star"));
        verify(pets,times(2)).manifest(false);
        verify(pets).manifest(true);
        verify(pets,never()).manifest();
    }
    @Test void petListAndUploadExposeSourceAndLayoutAndBuiltinNamesUseStableIds()throws Exception{
        var builtin=new AdminPetService.Item("character-dusk-star","暮星","published",0,"image/png",100,512,256,"a".repeat(64),Instant.EPOCH,Instant.EPOCH,null,"builtin","atlas");
        when(pets.list("","published",0,24)).thenReturn(new AdminPetService.Page(List.of(builtin),1,0,24));
        mvc.perform(get("/api/v1/admin/pets?status=published").with(administrator())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.data.items[0].id").value("character-dusk-star"))
                .andExpect(jsonPath("$.data.items[0].source").value("builtin")).andExpect(jsonPath("$.data.items[0].layout").value("atlas"));
        when(pets.update(eq("admin"),eq("character-dusk-star"),any())).thenReturn(builtin);
        mvc.perform(put("/api/v1/admin/pets/character-dusk-star").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"新名字\",\"revision\":0}")).andExpect(status().isOk());
        verify(pets).update(eq("admin"),eq("character-dusk-star"),argThat(input->input.revision()==0&&input.layout()==null&&input.dataUrl()==null));
        var uploaded=new AdminPetService.Item(ID,"动作猫","draft",1,"image/png",100,512,256,"b".repeat(64),Instant.now(),Instant.now(),null,"uploaded","atlas");
        when(pets.create(eq("admin"),any())).thenReturn(uploaded);
        mvc.perform(post("/api/v1/admin/pets").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"动作猫\",\"layout\":\"atlas\",\"dataUrl\":\"data:image/png;base64,AA==\"}")).andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.source").value("uploaded")).andExpect(jsonPath("$.data.layout").value("atlas"));
        verify(pets).create(eq("admin"),argThat(input->"atlas".equals(input.layout())));
    }
    @Test void newMutationsUsePrincipalAndForwardExpectedRevision()throws Exception{
        mvc.perform(put("/api/v1/admin/media/builtins/character-dusk-star/image-1?actor=intruder").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"改名\",\"category\":\"日常\",\"tags\":[\"开心\"],\"revision\":0}")).andExpect(status().isOk());
        verify(builtins).update(eq("admin"),eq("character-dusk-star"),eq("image-1"),argThat(input->input.revision()==0));
        mvc.perform(delete("/api/v1/admin/media/builtins/character-dusk-star/image-1?revision=2").with(administrator())).andExpect(status().isNoContent());verify(builtins).delete("admin","character-dusk-star","image-1",2L);
        mvc.perform(post("/api/v1/admin/pets/"+ID+"/publish").with(administrator()).contentType(MediaType.APPLICATION_JSON).content("{\"revision\":3}")).andExpect(status().isOk());verify(pets).publish("admin",ID,3L);
        mvc.perform(delete("/api/v1/admin/pets/"+ID+"?revision=4").with(administrator())).andExpect(status().isNoContent());verify(pets).delete("admin",ID,4L);
        mvc.perform(get("/api/v1/admin/pets?page=no").with(administrator())).andExpect(status().isBadRequest());
    }

    @Test void authorizedListPacksAndPrivatePreviewUseNoStoreAndCommonEnvelope()throws Exception{
        when(service.list("","image","draft","开心",0,24)).thenReturn(new AdminMediaModels.Page(List.of(item()),1,0,24));
        mvc.perform(get("/api/v1/admin/media?kind=image&status=draft&q=开心").with(administrator()))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.data.items[0].status").value("draft"));
        when(service.packs()).thenReturn(Map.of("items",List.of(Map.of("id","character-dusk-star","imageCount",10))));
        mvc.perform(get("/api/v1/admin/media/packs").with(administrator())).andExpect(jsonPath("$.data.items[0].imageCount").value(10));
        when(service.content(ID)).thenReturn(new AdminMediaModels.Content(new byte[]{1,2},"image/png","0".repeat(64)));
        mvc.perform(get("/api/v1/admin/media/"+ID+"/content").with(administrator())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.data.dataUrl").value("data:image/png;base64,AQI="));
    }

    @Test void mutationActorComesFromPrincipalAndVersionsAreForwarded()throws Exception{
        when(service.create(eq("admin"),any())).thenReturn(item());
        mvc.perform(post("/api/v1/admin/media?actor=other").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"packId\":\"character-dusk-star\",\"kind\":\"image\",\"name\":\"聚会\",\"category\":\"日常\",\"tags\":[\"开心\"],\"dataUrl\":\"data:image/png;base64,AQI=\"}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.id").value(ID));
        when(service.publish("admin",ID,3L)).thenReturn(item());
        mvc.perform(post("/api/v1/admin/media/"+ID+"/publish").with(administrator()).contentType(MediaType.APPLICATION_JSON).content("{\"revision\":3}"))
                .andExpect(status().isOk());verify(service).publish("admin",ID,3L);
        mvc.perform(delete("/api/v1/admin/media/"+ID+"?revision=4").with(administrator())).andExpect(status().isNoContent());verify(service).delete(ID,4L);
        mvc.perform(get("/api/v1/admin/media?page=wrong").with(administrator())).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        mvc.perform(delete("/api/v1/admin/media/"+ID).with(administrator())).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
    }

    @Test void publicManifestHasNoApiEnvelopeAndPublicContentUsesExistingAnonymousCorsPolicy()throws Exception{
        when(service.manifest()).thenReturn(mapper.createObjectNode().put("version",1).set("packs",mapper.createArrayNode()));
        mvc.perform(get("/media-packs/manifest.json").header("Origin","https://localhost")).andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin","*")).andExpect(header().string("Cache-Control","no-cache"))
                .andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.data").doesNotExist());
        when(service.publicContent("character-dusk-star","images","admin-"+ID+".png","abcdef123456"))
                .thenReturn(new AdminMediaModels.Content(new byte[]{1,2},"image/png","0".repeat(64)));
        mvc.perform(get("/media-packs/character-dusk-star/images/admin-"+ID+".png?v=abcdef123456"))
                .andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1,2})).andExpect(content().contentType("image/png"))
                .andExpect(header().string("X-Content-Type-Options","nosniff"));
        when(service.publicContent("character-dusk-star","images","admin-"+ID+".png",null))
                .thenThrow(new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","素材不存在。"));
        mvc.perform(get("/media-packs/character-dusk-star/images/admin-"+ID+".png")).andExpect(status().isNotFound());
    }

    @Test void uploadLimitBoundsFixedLengthAndChunkedBodiesBeforeJsonAllocation()throws Exception{
        mvc.perform(post("/api/v1/admin/media").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content(" ".repeat(AdminMediaRequestLimitFilter.MAX_BYTES+1))).andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("MEDIA_TOO_LARGE"));
        MockHttpServletRequest request=new MockHttpServletRequest("PUT","/api/v1/admin/media/"+ID);
        request.setContent(new byte[AdminMediaRequestLimitFilter.MAX_BYTES+1]);MockHttpServletResponse response=new MockHttpServletResponse();
        AtomicBoolean next=new AtomicBoolean();
        new AdminMediaRequestLimitFilter(mapper).doFilter(new HttpServletRequestWrapper(request){@Override public long getContentLengthLong(){return -1;}},response,(a,b)->next.set(true));
        assertEquals(413,response.getStatus());assertFalse(next.get());verifyNoInteractions(service);
    }

    @Test void petUploadLimitIsSeparateAndBoundsChunkedBodies()throws Exception{
        MockHttpServletRequest allowed=new MockHttpServletRequest("POST","/api/v1/admin/pets");allowed.setContent(new byte[AdminMediaRequestLimitFilter.MAX_BYTES+1]);
        AtomicBoolean next=new AtomicBoolean();new AdminMediaRequestLimitFilter(mapper).doFilter(allowed,new MockHttpServletResponse(),(a,b)->next.set(true));assertTrue(next.get());
        MockHttpServletRequest tooLarge=new MockHttpServletRequest("PUT","/api/v1/admin/pets/"+ID);tooLarge.setContent(new byte[3*1024*1024+1]);
        MockHttpServletResponse response=new MockHttpServletResponse();next.set(false);
        new AdminMediaRequestLimitFilter(mapper).doFilter(new HttpServletRequestWrapper(tooLarge){@Override public long getContentLengthLong(){return -1;}},response,(a,b)->next.set(true));
        assertEquals(413,response.getStatus());assertFalse(next.get());verifyNoInteractions(pets);
    }
}
