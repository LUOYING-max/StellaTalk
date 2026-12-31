package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class StickerPackPublicController {
    private final StickerPackService service;
    public StickerPackPublicController(StickerPackService service) { this.service = service; }
    @GetMapping("/media-packs/sticker-packs/manifest.json") public ResponseEntity<ObjectNode> manifest() {
        return ResponseEntity.ok().cacheControl(CacheControl.noCache()).header("X-Content-Type-Options", "nosniff").body(service.manifest());
    }
    @GetMapping("/media-packs/sticker-packs/{id}/items/{filename}") public ResponseEntity<byte[]> image(@PathVariable String id, @PathVariable String filename) {
        var image = service.publicContent(id, filename);
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable())
                .header("X-Content-Type-Options", "nosniff").eTag("\"" + image.sha256() + "\"")
                .contentType(MediaType.parseMediaType(image.mimeType())).body(image.bytes());
    }
}
