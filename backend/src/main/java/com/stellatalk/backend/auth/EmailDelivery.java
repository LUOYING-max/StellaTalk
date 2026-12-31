package com.stellatalk.backend.auth;

public interface EmailDelivery {
    void sendVerificationCode(String recipient, String code, long expiresInMinutes);

    void sendPasswordResetCode(String recipient, String code, long expiresInMinutes);
}
