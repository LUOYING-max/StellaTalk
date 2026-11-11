package com.stellatalk.backend.activity;

import org.springframework.boot.autoconfigure.security.SecurityProperties;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ActivityConfiguration {
    @Bean
    FilterRegistrationBean<UserActivityFilter> userActivityFilterRegistration(UserActivityService service) {
        FilterRegistrationBean<UserActivityFilter> registration =
                new FilterRegistrationBean<>(new UserActivityFilter(service));
        // Security's filter chain populates the principal before invoking the remaining servlet chain.
        registration.setOrder(SecurityProperties.DEFAULT_FILTER_ORDER + 1);
        registration.addUrlPatterns("/api/v1/*");
        return registration;
    }
}
