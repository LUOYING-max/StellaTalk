package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.moments.MomentsMediaService;
import java.util.Base64;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** Converts a public remote bitmap to a bounded attachment without forwarding credentials or logging media. */
@Service
public class McpMediaService {
    private final WebpageFetcher fetcher;
    private final java.util.concurrent.Semaphore active=new java.util.concurrent.Semaphore(2);
    public McpMediaService(WebpageFetcher fetcher){this.fetcher=fetcher;}
    public record Request(String url){@Override public String toString(){return "McpMediaRequest[resource=redacted]";}}
    public record Result(String mimeType,String data){@Override public String toString(){return "McpMediaResult[media=redacted]";}}
    public Result fetch(Request request){
        if(request==null || request.url()==null)throw invalid();
        if(!active.tryAcquire())throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"MCP_MEDIA_BUSY","图片读取繁忙，请稍后重试。");
        try{
            WebpageFetcher.Page page=fetcher.fetchMedia(request.url());
            String declared=page.contentType().split(";",2)[0].strip().toLowerCase(java.util.Locale.ROOT);
            int maximum=(declared.equals("image/gif")?5:2)*1024*1024;
            String actual=MomentsMediaService.validatedImageMime(page.body(),maximum);
            if(page.truncated() || actual==null || !actual.equals(declared))throw invalid();
            return new Result(actual,Base64.getEncoder().encodeToString(page.body()));
        }catch(ApiException failure){
            if(failure.getCode().startsWith("MCP_MEDIA"))throw failure;
            throw new ApiException(HttpStatus.BAD_GATEWAY,"MCP_MEDIA_FETCH_FAILED","图片暂时无法读取，请换一张公开图片重试。");
        }catch(RuntimeException failure){throw invalid();}
        finally{active.release();}
    }
    private ApiException invalid(){return new ApiException(HttpStatus.BAD_REQUEST,"MCP_MEDIA_INVALID","图片格式无效，或不是完整的受支持位图。");}
}
