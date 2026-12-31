package com.stellatalk.backend.media;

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
@RequestMapping("/api/v1/admin/media/builtins")
public class BuiltinMediaController {
    private final BuiltinMediaService service;
    private final AuthRateLimiter limiter;
    public BuiltinMediaController(BuiltinMediaService service,AuthRateLimiter limiter){this.service=service;this.limiter=limiter;}
    @GetMapping public ResponseEntity<ApiEnvelope<BuiltinMediaService.Page>> list(
            @RequestParam(defaultValue="")String packId,@RequestParam(defaultValue="")String kind,@RequestParam(defaultValue="")String q,
            @RequestParam(defaultValue="0")int page,@RequestParam(defaultValue="24")int size,HttpServletRequest request){
        limit(request,false);return response(service.list(packId,kind,q,page,size));
    }
    @PutMapping("/{packId}/{id}") public ResponseEntity<ApiEnvelope<BuiltinMediaService.Item>> update(
            @AuthenticationPrincipal UserPrincipal user,@PathVariable String packId,@PathVariable String id,
            @RequestBody BuiltinMediaService.Input input,HttpServletRequest request){limit(request,true);return response(service.update(user.userId(),packId,id,input));}
    @DeleteMapping("/{packId}/{id}") public ResponseEntity<Void> delete(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String packId,@PathVariable String id,@RequestParam Long revision,HttpServletRequest request){
        limit(request,true);service.delete(user.userId(),packId,id,revision);return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    @PostMapping("/{packId}/{id}/restore")public ResponseEntity<ApiEnvelope<BuiltinMediaService.Item>> restore(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String packId,@PathVariable String id,@RequestBody AdminMediaModels.RevisionRequest input,HttpServletRequest request){
        limit(request,true);return response(service.restore(user.userId(),packId,id,input==null?null:input.revision()));
    }
    @GetMapping("/{packId}/{id}/content") public ResponseEntity<ApiEnvelope<Map<String,String>>> content(
            @PathVariable String packId,@PathVariable String id,HttpServletRequest request){
        limit(request,false);var content=service.content(packId,id);return response(Map.of("dataUrl","data:"+content.mimeType()+";base64,"+Base64.getEncoder().encodeToString(content.bytes())));
    }
    private void limit(HttpServletRequest request,boolean write){limiter.check(request,write?"admin-builtin-write":"admin-builtin-read",write?60:180,Duration.ofMinutes(1));}
    @ExceptionHandler({MethodArgumentTypeMismatchException.class,MissingServletRequestParameterException.class})
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> parameters(){return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","分页或素材版本参数无效。"));}
    private static <T> ResponseEntity<ApiEnvelope<T>> response(T value){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma","no-cache").body(new ApiEnvelope<>(value));}
}
