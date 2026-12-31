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
@RequestMapping("/api/v1/admin/pets")
public class AdminPetController {
    private final AdminPetService service;
    private final AuthRateLimiter limiter;
    public AdminPetController(AdminPetService service,AuthRateLimiter limiter){this.service=service;this.limiter=limiter;}
    @GetMapping public ResponseEntity<ApiEnvelope<AdminPetService.Page>> list(@RequestParam(defaultValue="")String q,
            @RequestParam(defaultValue="")String status,@RequestParam(defaultValue="0")int page,@RequestParam(defaultValue="24")int size,HttpServletRequest request){limit(request,false);return response(service.list(q,status,page,size));}
    @PostMapping public ResponseEntity<ApiEnvelope<AdminPetService.Item>> create(@AuthenticationPrincipal UserPrincipal user,
            @RequestBody AdminPetService.Input body,HttpServletRequest request){limit(request,true);return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(new ApiEnvelope<>(service.create(user.userId(),body)));}
    @PutMapping("/{id}") public ResponseEntity<ApiEnvelope<AdminPetService.Item>> update(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id,@RequestBody AdminPetService.Input body,HttpServletRequest request){limit(request,true);return response(service.update(user.userId(),id,body));}
    @GetMapping("/{id}/content") public ResponseEntity<ApiEnvelope<Map<String,String>>> content(@PathVariable String id,HttpServletRequest request){
        limit(request,false);var content=service.content(id);return response(Map.of("dataUrl","data:"+content.mimeType()+";base64,"+Base64.getEncoder().encodeToString(content.bytes())));}
    @PostMapping("/{id}/publish") public ResponseEntity<ApiEnvelope<AdminPetService.Item>> publish(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id,@RequestBody AdminMediaModels.RevisionRequest body,HttpServletRequest request){limit(request,true);return response(service.publish(user.userId(),id,body==null?null:body.revision()));}
    @PostMapping("/{id}/withdraw") public ResponseEntity<ApiEnvelope<AdminPetService.Item>> withdraw(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id,@RequestBody AdminMediaModels.RevisionRequest body,HttpServletRequest request){limit(request,true);return response(service.withdraw(user.userId(),id,body==null?null:body.revision()));}
    @DeleteMapping("/{id}")public ResponseEntity<Void> delete(@AuthenticationPrincipal UserPrincipal user,@PathVariable String id,@RequestParam Long revision,HttpServletRequest request){limit(request,true);service.delete(user.userId(),id,revision);return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();}
    private void limit(HttpServletRequest request,boolean write){limiter.check(request,write?"admin-pet-write":"admin-pet-read",write?60:180,Duration.ofMinutes(1));}
    @ExceptionHandler({MethodArgumentTypeMismatchException.class,MissingServletRequestParameterException.class})
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> parameters(){return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","分页或宠物版本参数无效。"));}
    private static <T> ResponseEntity<ApiEnvelope<T>> response(T value){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma","no-cache").body(new ApiEnvelope<>(value));}
}
