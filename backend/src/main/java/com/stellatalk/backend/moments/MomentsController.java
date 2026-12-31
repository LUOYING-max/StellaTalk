package com.stellatalk.backend.moments;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.moments.MomentsModels.*;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

/** All timelines and identities come from the authenticated account; no public social endpoint is exposed. */
@RestController
@RequestMapping("/api/v1/me/moments")
public class MomentsController {
    private final MomentsService service;
    private final AuthRateLimiter limiter;
    public MomentsController(MomentsService service,AuthRateLimiter limiter){this.service=service;this.limiter=limiter;}
    @GetMapping("/configs")
    public ResponseEntity<ApiEnvelope<List<ConfigView>>> configs(Authentication auth,HttpServletRequest req){
        rate(req,"read",180);return response(service.configs(owner(auth)));
    }
    @PostMapping("/sync")
    public ResponseEntity<ApiEnvelope<List<ConfigView>>> sync(Authentication auth,HttpServletRequest req,@RequestBody SyncRequest body){
        rate(req,"sync",120);return response(service.sync(owner(auth),body));
    }
    @PutMapping("/configs/{personaId}")
    public ResponseEntity<ApiEnvelope<ConfigView>> save(Authentication auth,HttpServletRequest req,@PathVariable String personaId,@RequestBody ConfigRequest body){
        rate(req,"write",120);return response(service.save(owner(auth),personaId,body));
    }
    @GetMapping({"","/"})
    public ResponseEntity<ApiEnvelope<Page>> feed(Authentication auth,HttpServletRequest req,@RequestParam(required=false) String personaId,
            @RequestParam(required=false) String cursor,@RequestParam(defaultValue="20") Integer limit){
        rate(req,"read",180);return response(service.feed(owner(auth),personaId,cursor,limit));
    }
    @GetMapping("/posts/{id}")
    public ResponseEntity<ApiEnvelope<PostView>> get(Authentication auth,HttpServletRequest req,@PathVariable String id){
        rate(req,"read",180);return response(service.get(owner(auth),id));
    }
    @GetMapping("/personas/{personaId}/chat-context")
    public ResponseEntity<ApiEnvelope<ChatContextPage>> chatContext(Authentication auth,HttpServletRequest req,@PathVariable String personaId){
        rate(req,"read",180);return response(service.chatContext(owner(auth),personaId));
    }
    @GetMapping("/posts/updates")
    public ResponseEntity<ApiEnvelope<List<PostView>>> updates(Authentication auth,HttpServletRequest req,@RequestParam String ids,@RequestParam(required=false) String revisions){
        rate(req,"read",180);return response(service.updates(owner(auth),ids,revisions));
    }
    @GetMapping("/posts/sync")
    public ResponseEntity<ApiEnvelope<FeedSync>> syncFeed(Authentication auth,HttpServletRequest req,
            @RequestParam(required=false) String personaId,@RequestParam(required=false) String after,
            @RequestParam(required=false) String cursor,@RequestParam(required=false) String ids,
            @RequestParam(required=false) String revisions,@RequestParam(defaultValue="20") Integer limit,
            @RequestParam(defaultValue="false") boolean updatesOnly){
        rate(req,"read",180);return response(service.syncFeed(owner(auth),personaId,after,cursor,ids,revisions,limit,updatesOnly));
    }
    @PostMapping("/posts")
    public ResponseEntity<ApiEnvelope<PostView>> createUser(Authentication auth,HttpServletRequest req,@RequestBody PostRequest body){
        rate(req,"publish",30);return response(service.createUser(owner(auth),body));
    }
    @PostMapping("/personas/{personaId}/posts")
    public ResponseEntity<ApiEnvelope<PostView>> createPersona(Authentication auth,HttpServletRequest req,@PathVariable String personaId,@RequestBody PostRequest body){
        rate(req,"publish",30);return response(service.createPersona(owner(auth),personaId,body));
    }
    @PutMapping("/posts/{id}")
    public ResponseEntity<ApiEnvelope<PostView>> editUser(Authentication auth,HttpServletRequest req,@PathVariable String id,@RequestBody EditPostRequest body){
        rate(req,"write",120);return response(service.editUser(owner(auth),id,body));
    }
    @PutMapping("/personas/{personaId}/posts/{id}")
    public ResponseEntity<ApiEnvelope<PostView>> editPersona(Authentication auth,HttpServletRequest req,@PathVariable String personaId,@PathVariable String id,@RequestBody EditPostRequest body){
        rate(req,"write",120);return response(service.editPersona(owner(auth),personaId,id,body));
    }
    @GetMapping("/stats")
    public ResponseEntity<ApiEnvelope<Stats>> stats(Authentication auth,HttpServletRequest req,@RequestParam(required=false) String personaId){
        rate(req,"read",180);return response(service.stats(owner(auth),personaId));
    }
    @PostMapping("/personas/{personaId}/publish")
    public ResponseEntity<ApiEnvelope<PublishResult>> publish(Authentication auth,HttpServletRequest req,@PathVariable String personaId){
        rate(req,"publish",30);return response(service.publish(owner(auth),personaId));
    }
    @DeleteMapping("/posts/{id}")
    public ResponseEntity<Void> delete(Authentication auth,HttpServletRequest req,@PathVariable String id){
        rate(req,"write",120);service.delete(owner(auth),id);return empty();
    }
    @PutMapping("/posts/{id}/like")
    public ResponseEntity<ApiEnvelope<PostView>> like(Authentication auth,HttpServletRequest req,@PathVariable String id,@RequestBody LikeRequest body){
        rate(req,"write",120);return response(service.like(owner(auth),id,body));
    }
    @PostMapping("/posts/{id}/comments")
    public ResponseEntity<ApiEnvelope<PostView>> comment(Authentication auth,HttpServletRequest req,@PathVariable String id,@RequestBody CommentRequest body){
        rate(req,"comment",30);return response(service.comment(owner(auth),id,body));
    }
    @DeleteMapping("/posts/{id}/comments/{commentId}")
    public ResponseEntity<ApiEnvelope<PostView>> deleteComment(Authentication auth,HttpServletRequest req,@PathVariable String id,@PathVariable String commentId){
        rate(req,"write",120);return response(service.deleteComment(owner(auth),id,commentId));
    }
    @GetMapping("/notifications")
    public ResponseEntity<ApiEnvelope<List<NotificationView>>> notifications(Authentication auth,HttpServletRequest req){
        rate(req,"notifications",180);return response(service.notifications(owner(auth)));
    }
    @PostMapping("/notifications/{id}/read")
    public ResponseEntity<Void> read(Authentication auth,HttpServletRequest req,@PathVariable String id){
        rate(req,"read-state",240);service.read(owner(auth),id);return empty();
    }
    private void rate(HttpServletRequest request,String operation,int maximum){limiter.check(request,"moments-"+operation,maximum,Duration.ofMinutes(1));}
    private String owner(Authentication auth){return ((UserPrincipal)auth.getPrincipal()).userId();}
    private <T> ResponseEntity<ApiEnvelope<T>> response(T data){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma","no-cache").body(new ApiEnvelope<>(data));}
    private ResponseEntity<Void> empty(){return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).header("Pragma","no-cache").build();}
}
