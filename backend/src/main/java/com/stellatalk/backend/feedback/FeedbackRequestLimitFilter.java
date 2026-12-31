package com.stellatalk.backend.feedback;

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

/** Limits both declared and chunked JSON before deserialization; enough for 4000 escaped Unicode characters. */
@Component
@Order(Ordered.LOWEST_PRECEDENCE - 100)
public class FeedbackRequestLimitFilter extends OncePerRequestFilter {
    static final int MAXIMUM_BYTES = 64 * 1024;
    /** Base64 images ride in the message JSON only; reads stay on the small limit. */
    static final int MAXIMUM_IMAGE_BYTES = 4 * 1024 * 1024;
    private final ObjectMapper mapper;

    public FeedbackRequestLimitFilter(ObjectMapper mapper) { this.mapper = mapper; }

    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !(path.equals("/api/v1/me/feedback") || path.startsWith("/api/v1/me/feedback/")
                || path.equals("/api/v1/admin/feedback") || path.startsWith("/api/v1/admin/feedback/"));
    }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Pragma", "no-cache");
        if (!"POST".equals(request.getMethod())) {
            chain.doFilter(request, response);
            return;
        }
        String path = request.getRequestURI().substring(request.getContextPath().length());
        int maximum = path.endsWith("/messages") || path.equals("/api/v1/me/feedback")
                || path.equals("/api/v1/admin/feedback")
                ? MAXIMUM_IMAGE_BYTES
                : MAXIMUM_BYTES;
        if (request.getContentLengthLong() > maximum) { reject(response); return; }
        byte[] body = request.getInputStream().readNBytes(maximum + 1);
        if (body.length > maximum) { reject(response); return; }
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

    private void reject(HttpServletResponse response) throws IOException {
        response.setStatus(413);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        mapper.writeValue(response.getOutputStream(), new ApiErrorResponse(new ApiError("FEEDBACK_TOO_LARGE",
                "反馈请求超过大小限制。", false, UUID.randomUUID().toString(), List.of())));
    }
}
