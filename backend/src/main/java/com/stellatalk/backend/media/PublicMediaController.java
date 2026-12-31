package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Explicit controller mappings precede the existing disk resource handler. */
@RestController
public class PublicMediaController {
    private final AdminMediaService service;
    public PublicMediaController(AdminMediaService service){this.service=service;}

    @GetMapping("/media-packs/manifest.json")
    public ResponseEntity<ObjectNode> manifest(){return ResponseEntity.ok().cacheControl(CacheControl.noCache())
            .header("X-Content-Type-Options","nosniff").body(service.manifest());}

    @GetMapping("/media-packs/{packId}/{folder}/{filename:admin-.+}")
    public ResponseEntity<byte[]> content(@PathVariable String packId,@PathVariable String folder,@PathVariable String filename,
            @RequestParam(name="v",required=false) String version){
        AdminMediaModels.Content content=service.publicContent(packId,folder,filename,version);
        // Revalidate on every reuse: withdrawal must not leave a freshly usable public cache entry.
        return ResponseEntity.ok().cacheControl(CacheControl.noCache()).contentType(MediaType.parseMediaType(content.mimeType()))
                .header("X-Content-Type-Options","nosniff").body(content.bytes());
    }
}
