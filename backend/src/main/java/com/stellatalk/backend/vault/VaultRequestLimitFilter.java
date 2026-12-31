package com.stellatalk.backend.vault;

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
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Bound JSON reads, including chunked bodies, before Jackson allocates the request tree. */
@Component
@Order(Ordered.LOWEST_PRECEDENCE - 100)
public class VaultRequestLimitFilter extends OncePerRequestFilter {
    public static final int MAX_PERSONA_REQUEST_BYTES = 40 * 1024 * 1024;
    private static final int MAX_CONNECTION_REQUEST_BYTES = 2 * 1024 * 1024;
    private final int maximumBytes;
    private final ObjectMapper mapper;

    public VaultRequestLimitFilter(@Value("${app.vault.max-request-bytes:41943040}") int maximumBytes,
            ObjectMapper mapper) {
        this.maximumBytes = Math.max(1024, Math.min(maximumBytes, MAX_PERSONA_REQUEST_BYTES));
        this.mapper = mapper;
    }

    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !(path.equals("/api/v1/me/vault") || path.startsWith("/api/v1/me/vault/"));
    }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Pragma", "no-cache");
        if (!request.getMethod().equals("PUT")) {
            chain.doFilter(request, response);
            return;
        }
        String path = request.getRequestURI().substring(request.getContextPath().length());
        int requestMaximumBytes = path.startsWith("/api/v1/me/vault/persona/")
                ? maximumBytes : Math.min(maximumBytes, MAX_CONNECTION_REQUEST_BYTES);
        if (request.getContentLengthLong() > requestMaximumBytes) {
            reject(response);
            return;
        }
        byte[] body = request.getInputStream().readNBytes(requestMaximumBytes + 1);
        if (body.length > requestMaximumBytes) {
            reject(response);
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

    private void reject(HttpServletResponse response) throws IOException {
        response.setStatus(413);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        mapper.writeValue(response.getOutputStream(), new ApiErrorResponse(new ApiError("VAULT_TOO_LARGE",
                "云存储请求超过大小限制。", false, UUID.randomUUID().toString(), List.of())));
    }
}
