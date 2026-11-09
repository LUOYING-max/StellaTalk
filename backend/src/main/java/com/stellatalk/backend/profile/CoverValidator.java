package com.stellatalk.backend.profile;

public final class CoverValidator {
    public static final int MAX_DATA_URL_LENGTH = 2 * 1024 * 1024;

    private CoverValidator() { }

    public static boolean isValid(String value) {
        return value == null || value.isEmpty()
                || AvatarValidator.isImageDataUrl(value, MAX_DATA_URL_LENGTH);
    }
}
