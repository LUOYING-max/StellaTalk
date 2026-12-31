package com.stellatalk.backend.activity;

import com.stellatalk.backend.auth.UserPrincipal;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

public class UserActivityFilter extends OncePerRequestFilter {
    private final UserActivityService activity;

    public UserActivityFilter(UserActivityService activity) {
        this.activity = activity;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (path.startsWith("/api/v1/") && !path.equals("/api/v1/admin") && !path.startsWith("/api/v1/admin/")
                && !"OPTIONS".equals(request.getMethod()) && authentication != null
                && authentication.isAuthenticated() && authentication.getPrincipal() instanceof UserPrincipal user)
            activity.record(user.userId());
        chain.doFilter(request, response);
    }
}
