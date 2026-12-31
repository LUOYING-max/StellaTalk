package com.stellatalk.backend.auth;

import com.stellatalk.backend.common.ApiException;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;

/** Shared registration rule. Java's Unicode-aware pattern counts code points, including supplementary Han. */
public final class UsernamePolicy {
    public static final String REGEXP = "[\\p{IsHan}A-Za-z0-9_.-]{3,32}";
    private static final Pattern ALLOWED_USERNAME = Pattern.compile(REGEXP);

    private UsernamePolicy() {
    }

    public static boolean isValid(String username) {
        return username != null && ALLOWED_USERNAME.matcher(username).matches();
    }

    public static void requireValid(String username) {
        if (!isValid(username)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION",
                    "用户名须为 3–32 个字符，仅支持汉字、ASCII 字母、数字、下划线、点或连字符。");
        }
    }
}
