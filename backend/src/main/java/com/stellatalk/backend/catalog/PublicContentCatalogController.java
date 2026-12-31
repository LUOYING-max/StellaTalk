package com.stellatalk.backend.catalog;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class PublicContentCatalogController {
    private final ContentCatalogService service;
    public PublicContentCatalogController(ContentCatalogService service) { this.service = service; }
    @GetMapping("/media-packs/catalog/{kind}/manifest.json")
    public ResponseEntity<ObjectNode> manifest(@PathVariable String kind) {
        return ResponseEntity.ok().cacheControl(CacheControl.noCache()).header("X-Content-Type-Options", "nosniff").body(service.manifest(kind));
    }
}
