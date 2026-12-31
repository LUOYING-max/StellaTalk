package com.stellatalk.backend.common;

import org.springframework.http.HttpStatus;

public class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    private final String safeMessage;

    public ApiException(HttpStatus status, String code, String safeMessage) {
        super(safeMessage);
        this.status = status;
        this.code = code;
        this.safeMessage = safeMessage;
    }

    public HttpStatus getStatus() { return status; }
    public String getCode() { return code; }
    public String getSafeMessage() { return safeMessage; }
}
