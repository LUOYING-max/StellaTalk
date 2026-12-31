package com.stellatalk.backend.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.auth.SessionAuthenticationFilter;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiError;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiErrorResponse;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.security.authorization.AuthorizationDecision;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.admin.AdminGrantService;
import com.stellatalk.backend.admin.AdminAccessService;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration
@EnableConfigurationProperties(AdminProperties.class)
public class SecurityConfig {
    @Bean
    SessionAuthenticationFilter sessionAuthenticationFilter(AuthSessionRepository sessions, java.time.Clock clock) {
        return new SessionAuthenticationFilter(sessions, clock);
    }

    @Bean
    FilterRegistrationBean<SessionAuthenticationFilter> sessionFilterContainerRegistration(
            SessionAuthenticationFilter filter) {
        FilterRegistrationBean<SessionAuthenticationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }

    @Bean
    AdminGrantService adminGrantService(AdminAccessService administrators, PasswordEncoder passwords, java.time.Clock clock) {
        return new AdminGrantService(administrators, passwords, clock);
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(CorsProperties properties) {
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(properties.origins());
        cors.setAllowedMethods(List.of("GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"));
        cors.setAllowedHeaders(List.of("Authorization", "Content-Type", "Accept", "X-Admin-Grant"));
        cors.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        CorsConfiguration publicMedia = new CorsConfiguration();
        publicMedia.setAllowedOrigins(List.of("*"));
        publicMedia.setAllowedMethods(List.of("GET", "HEAD", "OPTIONS"));
        publicMedia.setAllowedHeaders(List.of("Accept", "Content-Type", "Range"));
        publicMedia.setExposedHeaders(List.of("Content-Length", "Content-Range", "Accept-Ranges"));
        publicMedia.setAllowCredentials(false);
        publicMedia.setMaxAge(3600L);
        source.registerCorsConfiguration("/media-packs/**", publicMedia);
        source.registerCorsConfiguration("/tutorial-videos/**", publicMedia);
        return source;
    }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, SessionAuthenticationFilter sessionFilter,
            ObjectMapper objectMapper, AdminAccessService administrators, AdminGrantService grants) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/register", "/api/v1/auth/verify-email",
                                "/api/v1/auth/resend-verification", "/api/v1/auth/forgot-password",
                                "/api/v1/auth/reset-password", "/api/v1/auth/login").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/version").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/tutorials/api-configuration", "/api/v1/tutorials/api-configuration/providers", "/tutorial-videos/**").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/tutorial-videos/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/media-packs/**").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/media-packs/**").permitAll()
                        // These routes authenticate an opaque, server-stored device credential instead of a Bearer.
                        .requestMatchers(HttpMethod.POST, "/api/v1/admin/resume", "/api/v1/admin/device-session/logout").permitAll()
                        .requestMatchers("/actuator/health").permitAll()
                        .requestMatchers("/api/v1/admin/**").access((authentication, context) -> {
                            var current = authentication.get();
                            if (!current.isAuthenticated() || !(current.getPrincipal() instanceof UserPrincipal user))
                                return new AuthorizationDecision(false);
                            var request = context.getRequest();
                            String path = request.getRequestURI().substring(request.getContextPath().length());
                            boolean permissionAction = "POST".equals(request.getMethod())
                                    && (path.equals("/api/v1/admin/unlock") || path.equals("/api/v1/admin/lock"));
                            boolean changesAdministrator = path.matches("/api/v1/admin/users/[^/]+/administrator")
                                    && ("POST".equals(request.getMethod()) || "DELETE".equals(request.getMethod()));
                            if (changesAdministrator && !administrators.isSuperAdministrator(user.userId()))
                                return new AuthorizationDecision(false);
                            return new AuthorizationDecision(permissionAction
                                    ? administrators.accessFor(user.userId()) != null
                                    : grants.isValid(user.userId(), request.getHeader("Authorization"),
                                            request.getHeader("X-Admin-Grant")));
                        })
                        .anyRequest().authenticated())
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, exception) -> {
                            response.setStatus(HttpStatus.UNAUTHORIZED.value());
                            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            objectMapper.writeValue(response.getOutputStream(), new ApiErrorResponse(
                                    new ApiError("SESSION_EXPIRED", "请登录后继续。", false,
                                            UUID.randomUUID().toString(), List.of())));
                        })
                        .accessDeniedHandler((request, response, exception) -> {
                            response.setStatus(HttpStatus.FORBIDDEN.value());
                            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            objectMapper.writeValue(response.getOutputStream(), new ApiErrorResponse(
                                    new ApiError("FORBIDDEN", "当前操作不可用。", false,
                                            UUID.randomUUID().toString(), List.of())));
                        }))
                .addFilterBefore(sessionFilter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }
}
