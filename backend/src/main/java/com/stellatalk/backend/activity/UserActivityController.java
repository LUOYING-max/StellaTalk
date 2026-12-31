package com.stellatalk.backend.activity;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
// 开源版默认关闭账号活跃度采集。
@ConditionalOnProperty(name = "app.activity.enabled", havingValue = "true")
public class UserActivityController {
    /** Authentication and recording are performed by the existing security and activity filters. */
    @PostMapping("/api/v1/me/activity")
    public ResponseEntity<Void> heartbeat() {
        return ResponseEntity.noContent().build();
    }
}
