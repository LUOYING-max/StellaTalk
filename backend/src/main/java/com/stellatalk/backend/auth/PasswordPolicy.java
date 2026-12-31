package com.stellatalk.backend.auth;

import com.stellatalk.backend.common.ApiException;
import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpStatus;

/**
 * Shared password rule for registration and password reset.
 *
 * <p>Length is counted in Unicode code points so a Chinese password receives the same
 * character minimum as the client. BCrypt only consumes the first 72 bytes of a value,
 * so the UTF-8 byte limit prevents silently truncated credentials.</p>
 */
public final class PasswordPolicy {
    public static final int MIN_CODE_POINTS = 10;
    public static final int MAX_UTF8_BYTES = 72;

    private PasswordPolicy() {
    }

    public static boolean isValid(String password) {
        return password != null
                && password.codePointCount(0, password.length()) >= MIN_CODE_POINTS
                && !exceedsByteLimit(password);
    }

    /** Login accepts older values but must never pass more than BCrypt can consume. */
    public static boolean exceedsByteLimit(String password) {
        return password != null && password.getBytes(StandardCharsets.UTF_8).length > MAX_UTF8_BYTES;
    }

    public static void requireValid(String password) {
        if (!isValid(password)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION",
                    "密码须为至少 " + MIN_CODE_POINTS + " 个字符，且 UTF-8 长度不超过 "
                            + MAX_UTF8_BYTES + " 字节。");
        }
    }
}
