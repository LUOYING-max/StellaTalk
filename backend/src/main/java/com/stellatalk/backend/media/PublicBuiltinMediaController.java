package com.stellatalk.backend.media;

import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class PublicBuiltinMediaController {
    private final BuiltinMediaService service;
    public PublicBuiltinMediaController(BuiltinMediaService service){this.service=service;}
    @GetMapping("/media-packs/{packId}/{folder}/{filename:override-.+}")
    public ResponseEntity<byte[]> content(@PathVariable String packId,@PathVariable String folder,@PathVariable String filename,
            @RequestParam(name="v",required=false)String version){
        var content=service.publicContent(packId,folder,filename,version);
        return ResponseEntity.ok().cacheControl(CacheControl.noCache()).header("X-Content-Type-Options","nosniff")
                .contentType(MediaType.parseMediaType(content.mimeType())).body(content.bytes());
    }
}
