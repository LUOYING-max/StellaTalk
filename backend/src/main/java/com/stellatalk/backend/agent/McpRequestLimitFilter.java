package com.stellatalk.backend.agent;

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

/** Bounds JSON, including chunked bodies, before Jackson allocates the argument tree. */
@Component
@Order(Ordered.LOWEST_PRECEDENCE - 98)
public class McpRequestLimitFilter extends OncePerRequestFilter {
    private static final int MAX_BYTES = 96 * 1024;
    private final ObjectMapper mapper;
    public McpRequestLimitFilter(ObjectMapper mapper) { this.mapper = mapper; }

    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !path.startsWith("/api/v1/me/agent/mcp/") && !path.equals("/api/v1/me/agent/webpage");
    }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Pragma", "no-cache");
        if (!request.getMethod().equals("PUT") && !request.getMethod().equals("POST")) {
            chain.doFilter(request, response);
            return;
        }
        boolean webpage = request.getRequestURI().endsWith("/agent/webpage");
        int maxBytes = webpage ? 8192 : MAX_BYTES;
        byte[] body = request.getContentLengthLong() > maxBytes ? new byte[maxBytes + 1]
                : request.getInputStream().readNBytes(maxBytes + 1);
        if (body.length > maxBytes) {
            response.setStatus(413);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            mapper.writeValue(response.getOutputStream(), new ApiErrorResponse(new ApiError(webpage ? "WEBPAGE_TOO_LARGE" : "MCP_TOO_LARGE",
                    "工具请求过大，请缩小查询范围。", false, UUID.randomUUID().toString(), List.of())));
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
