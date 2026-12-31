package com.stellatalk.backend.release;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.stellatalk.backend.config.ReleaseProperties;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class VersionControllerTest {
    @Test
    void reportsConfiguredReleaseMetadataWithoutAuthentication() throws Exception {
        ReleaseProperties properties = new ReleaseProperties(
                "0.2.0", "v1", "1.0.28", "1.0.29",
                "https://example.test/stellatalk-1.0.29.apk",
                "https://example.test/releases/1.0.29", "stable",
                "新增伙伴旁白\n优化素材库加载");
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new VersionController(properties)).build();

        mvc.perform(get("/api/v1/version"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("stellatalk"))
                .andExpect(jsonPath("$.data.version").value("0.2.0"))
                .andExpect(jsonPath("$.data.apiVersion").value("v1"))
                .andExpect(jsonPath("$.data.clientMinVersion").value("1.0.28"))
                .andExpect(jsonPath("$.data.clientLatestVersion").value("1.0.29"))
                .andExpect(jsonPath("$.data.releaseNotes").value("新增伙伴旁白\n优化素材库加载"))
                .andExpect(jsonPath("$.data.channel").value("stable"));
    }

    @Test
    void blankConfigurationFallsBackToSafeDefaults() {
        ReleaseProperties properties = new ReleaseProperties(null, null, null, null, null, null, null, null);

        org.junit.jupiter.api.Assertions.assertEquals("0.0.0", properties.version());
        org.junit.jupiter.api.Assertions.assertEquals("v1", properties.apiVersion());
        org.junit.jupiter.api.Assertions.assertEquals("1.0.0", properties.clientMinVersion());
        org.junit.jupiter.api.Assertions.assertEquals("0.0.0", properties.clientLatestVersion());
        org.junit.jupiter.api.Assertions.assertEquals("", properties.androidDownloadUrl());
        org.junit.jupiter.api.Assertions.assertEquals("stable", properties.channel());
    }
}
