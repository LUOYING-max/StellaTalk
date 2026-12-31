package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiError;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiErrorResponse;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Bound JSON data URLs before Jackson allocates a tree, including chunked requests. */
@Component
@Order(Ordered.LOWEST_PRECEDENCE-100)
public class AdminMediaRequestLimitFilter extends OncePerRequestFilter {
    static final int MAX_BYTES=208*1024;
    private final ObjectMapper mapper;
    public AdminMediaRequestLimitFilter(ObjectMapper mapper){this.mapper=mapper;}
    @Override protected boolean shouldNotFilter(HttpServletRequest request){
        String path=request.getRequestURI().substring(request.getContextPath().length());
        return !(path.equals("/api/v1/admin/media") || path.startsWith("/api/v1/admin/media/")
                || path.equals("/api/v1/admin/pets") || path.startsWith("/api/v1/admin/pets/")
                || path.startsWith("/api/v1/admin/catalog/"))
                || !(request.getMethod().equals("POST") || request.getMethod().equals("PUT"));
    }
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain)throws ServletException,IOException{
        boolean pet=request.getRequestURI().substring(request.getContextPath().length()).startsWith("/api/v1/admin/pets");
        boolean catalog=request.getRequestURI().substring(request.getContextPath().length()).startsWith("/api/v1/admin/catalog/");
        int limit=pet?3*1024*1024:catalog?512*1024:MAX_BYTES;
        if(request.getContentLengthLong()>limit){reject(response,pet,catalog);return;}
        byte[] body=request.getInputStream().readNBytes(limit+1);
        if(body.length>limit){reject(response,pet,catalog);return;}
        ByteArrayInputStream bytes=new ByteArrayInputStream(body);
        chain.doFilter(new HttpServletRequestWrapper(request){
            @Override public ServletInputStream getInputStream(){return new ServletInputStream(){
                @Override public int read(){return bytes.read();}
                @Override public int read(byte[] b,int offset,int length){return bytes.read(b,offset,length);}
                @Override public boolean isFinished(){return bytes.available()==0;}
                @Override public boolean isReady(){return true;}
                @Override public void setReadListener(ReadListener listener){throw new UnsupportedOperationException();}
            };}
        },response);
    }
    private void reject(HttpServletResponse response,boolean pet,boolean catalog)throws IOException{
        response.setStatus(413);response.setContentType(MediaType.APPLICATION_JSON_VALUE);response.setHeader("Cache-Control","no-store");
        mapper.writeValue(response.getOutputStream(),new ApiErrorResponse(new ApiError(catalog?"CATALOG_TOO_LARGE":"MEDIA_TOO_LARGE",pet?"宠物请求过大，图片不能超过 2 MiB。":catalog?"内容请求不能超过 512 KiB。":"素材请求过大，请先压缩图片（成品不超过 140 KiB）。",false,UUID.randomUUID().toString(),List.of())));
    }
}
