package com.stellatalk.backend.companion;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.stellatalk.backend.auth.UserPrincipal;
import java.security.Principal;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

@ExtendWith(MockitoExtension.class)
class CompanionProfileControllerTest {
    private static final Instant NOW = Instant.parse("2026-10-31T12:00:00Z");
    private static final Principal AUTH = new UsernamePasswordAuthenticationToken(new UserPrincipal("owner-a"), "unused");

    @Mock CompanionProfileService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.standaloneSetup(new CompanionProfileController(service)).build();
    }

    @Test
    void listUsesTheAuthenticatedOwnerAndReturnsADataArray() throws Exception {
        when(service.list("owner-a")).thenReturn(List.of(
                new CompanionProfileService.CompanionView("same-id", "星语", "🌟", NOW, NOW)));
        mvc.perform(get("/api/v1/me/companions").principal(AUTH).param("ownerId", "owner-b"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].id").value("same-id"))
                .andExpect(jsonPath("$.data[0].displayName").value("星语"))
                .andExpect(jsonPath("$.data[0].ownerId").doesNotExist());
        verify(service).list("owner-a");
    }

    @Test
    void putCannotUseAnOwnerInjectedIntoTheBodyOrQuery() throws Exception {
        when(service.upsert(eq("owner-a"), eq("same-id"), any())).thenReturn(
                new CompanionProfileService.CompanionView("same-id", "星语", "🌟", NOW, NOW));
        mvc.perform(put("/api/v1/me/companions/same-id").principal(AUTH).param("ownerId", "owner-b")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"displayName\":\"星语\",\"avatar\":\"🌟\",\"ownerId\":\"owner-b\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value("same-id"));
        ArgumentCaptor<CompanionProfileService.UpsertCompanionRequest> request =
                ArgumentCaptor.forClass(CompanionProfileService.UpsertCompanionRequest.class);
        verify(service).upsert(eq("owner-a"), eq("same-id"), request.capture());
        org.junit.jupiter.api.Assertions.assertEquals("星语", request.getValue().displayName());
        org.junit.jupiter.api.Assertions.assertEquals("🌟", request.getValue().avatar());
    }

    @Test
    void deleteUsesTheAuthenticatedOwnerAndReturnsAnEmpty204() throws Exception {
        mvc.perform(delete("/api/v1/me/companions/same-id").principal(AUTH).param("ownerId", "owner-b"))
                .andExpect(status().isNoContent()).andExpect(content().string(""));
        verify(service).delete("owner-a", "same-id");
    }
}
