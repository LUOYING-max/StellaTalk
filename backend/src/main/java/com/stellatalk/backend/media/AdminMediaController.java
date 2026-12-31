package com.stellatalk.backend.media;

import static com.stellatalk.backend.media.AdminMediaModels.*;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.common.ApiExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.bind.MissingServletRequestParameterException;

@RestController
@RequestMapping("/api/v1/admin/media")
public class AdminMediaController {
    private final AdminMediaService service;
    private final AuthRateLimiter limiter;
    public AdminMediaController(AdminMediaService service,AuthRateLimiter limiter){this.service=service;this.limiter=limiter;}

    @GetMapping
    public ResponseEntity<ApiEnvelope<Page>> list(@RequestParam(defaultValue="") String packId,
            @RequestParam(defaultValue="") String kind,@RequestParam(defaultValue="") String status,
            @RequestParam(defaultValue="") String q,@RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="24") int size,HttpServletRequest request){
        read(request);return response(service.list(packId,kind,status,q,page,size));
    }
    @GetMapping("/packs")
    public ResponseEntity<ApiEnvelope<Map<String,Object>>> packs(HttpServletRequest request){read(request);return response(service.packs());}
    @GetMapping("/{id}")
    public ResponseEntity<ApiEnvelope<Item>> get(@PathVariable String id,HttpServletRequest request){read(request);return response(service.get(id));}
    @GetMapping("/{id}/content")
    public ResponseEntity<ApiEnvelope<Map<String,String>>> content(@PathVariable String id,HttpServletRequest request){
        read(request);Content content=service.content(id);
        return response(Map.of("dataUrl","data:"+content.mimeType()+";base64,"+Base64.getEncoder().encodeToString(content.bytes())));
    }
    @PostMapping
    public ResponseEntity<ApiEnvelope<Item>> create(@AuthenticationPrincipal UserPrincipal user,@RequestBody SaveRequest body,HttpServletRequest request){
        write(request);return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).header("Pragma","no-cache")
                .body(new ApiEnvelope<>(service.create(user.userId(),body)));
    }
    @PutMapping("/{id}")
    public ResponseEntity<ApiEnvelope<Item>> update(@AuthenticationPrincipal UserPrincipal user,@PathVariable String id,
            @RequestBody SaveRequest body,HttpServletRequest request){write(request);return response(service.update(user.userId(),id,body));}
    @PostMapping("/{id}/publish")
    public ResponseEntity<ApiEnvelope<Item>> publish(@AuthenticationPrincipal UserPrincipal user,@PathVariable String id,
            @RequestBody RevisionRequest body,HttpServletRequest request){write(request);return response(service.publish(user.userId(),id,body==null?null:body.revision()));}
    @PostMapping("/{id}/withdraw")
    public ResponseEntity<ApiEnvelope<Item>> withdraw(@AuthenticationPrincipal UserPrincipal user,@PathVariable String id,
            @RequestBody RevisionRequest body,HttpServletRequest request){write(request);return response(service.withdraw(user.userId(),id,body==null?null:body.revision()));}
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id,@RequestParam Long revision,HttpServletRequest request){
        write(request);service.delete(id,revision);return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    @ExceptionHandler({MethodArgumentTypeMismatchException.class,MissingServletRequestParameterException.class})
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> invalidParameters(){return new ApiExceptionHandler().handleApiException(
            new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","分页或素材版本参数无效。"));}
    private void read(HttpServletRequest request){limiter.check(request,"admin-media-read",180,Duration.ofMinutes(1));}
    private void write(HttpServletRequest request){limiter.check(request,"admin-media-write",60,Duration.ofMinutes(1));}
    private static <T> ResponseEntity<ApiEnvelope<T>> response(T value){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma","no-cache").body(new ApiEnvelope<>(value));}
}
