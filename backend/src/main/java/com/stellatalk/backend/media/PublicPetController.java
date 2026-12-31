package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class PublicPetController {
    private final AdminPetService service;
    public PublicPetController(AdminPetService service){this.service=service;}
    @GetMapping("/media-packs/pets/manifest.json")public ResponseEntity<ObjectNode> manifest(@RequestParam(name="includeAtlas",defaultValue="false")boolean includeAtlas){return ResponseEntity.ok().cacheControl(CacheControl.noCache()).header("X-Content-Type-Options","nosniff").body(service.manifest(includeAtlas));}
    @GetMapping("/media-packs/pets/{id}/image")public ResponseEntity<byte[]> content(@PathVariable String id,@RequestParam(name="v",required=false)String version){
        var content=service.publicContent(id,version);return ResponseEntity.ok().cacheControl(CacheControl.noCache()).header("X-Content-Type-Options","nosniff").contentType(MediaType.parseMediaType(content.mimeType())).body(content.bytes());
    }
}
