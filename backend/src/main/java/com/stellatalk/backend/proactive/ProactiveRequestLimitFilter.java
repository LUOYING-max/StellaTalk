package com.stellatalk.backend.proactive;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiError;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiErrorResponse;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Enforce the body ceiling even for chunked requests before JSON parsing. */
@Component
@Order(Ordered.LOWEST_PRECEDENCE - 99)
public class ProactiveRequestLimitFilter extends OncePerRequestFilter {
    private static final int MAXIMUM_BYTES = 128 * 1024;
    private final ObjectMapper mapper;
    public ProactiveRequestLimitFilter(ObjectMapper mapper) { this.mapper = mapper; }

    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !(path.equals("/api/v1/me/proactive") || path.startsWith("/api/v1/me/proactive/"));
    }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Pragma", "no-cache");
        if (!request.getMethod().equals("PUT") && !request.getMethod().equals("POST")) {
            chain.doFilter(request, response);
            return;
        }
        byte[] body = request.getContentLengthLong() > MAXIMUM_BYTES
                ? new byte[MAXIMUM_BYTES + 1] : request.getInputStream().readNBytes(MAXIMUM_BYTES + 1);
        if (body.length > MAXIMUM_BYTES) {
            response.setStatus(413);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            mapper.writeValue(response.getOutputStream(), new ApiErrorResponse(new ApiError("PROACTIVE_TOO_LARGE",
                    "主动消息请求超过大小限制。", false, UUID.randomUUID().toString(), List.of())));
            return;
        }
        ByteArrayInputStream bytes = new ByteArrayInputStream(body);
        chain.doFilter(new HttpServletRequestWrapper(request) {
            @Override public ServletInputStream getInputStream() {
                return new ServletInputStream() {
                    @Override public int read() { return bytes.read(); }
                    @Override public int read(byte[] buffer, int offset, int length) { return bytes.read(buffer, offset, length); }
                    @Override public boolean isFinished() { return bytes.available() == 0; }
                    @Override public boolean isReady() { return true; }
                    @Override public void setReadListener(ReadListener listener) { throw new UnsupportedOperationException(); }
                };
            }
        }, response);
    }
}
