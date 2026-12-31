package com.stellatalk.backend.vault;

import com.stellatalk.backend.common.ApiException;
import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** Server-managed encryption. The master key never enters the database or client bundle. */
@Component
public class VaultCipher {
    private final SecretKeySpec key;
    private final Environment environment;
    private final SecureRandom random = new SecureRandom();

    public VaultCipher(@Value("${app.vault.encryption-key:}") String encodedKey, Environment environment) {
        this.environment = environment;
        SecretKeySpec decoded = null;
        try {
            byte[] bytes = Base64.getDecoder().decode(encodedKey);
            if (bytes.length == 32 && Base64.getEncoder().encodeToString(bytes).equals(encodedKey)) {
                decoded = new SecretKeySpec(bytes, "AES");
            }
            Arrays.fill(bytes, (byte) 0);
        } catch (IllegalArgumentException ignored) {
            // Never include configuration contents in startup or API errors.
        }
        this.key = decoded;
    }

    @PostConstruct
    void validateProductionKey() {
        if (environment.acceptsProfiles(Profiles.of("prod")) && key == null) {
            throw new IllegalStateException("Production requires VAULT_ENCRYPTION_KEY: a private Base64-encoded 32-byte key");
        }
    }

    public void requireAvailable() {
        if (key == null) throw unavailable();
    }

    public String encrypt(String owner, String kind, String id, long version, String plaintext) {
        requireAvailable();
        byte[] iv = new byte[12];
        random.nextBytes(iv);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(aad(owner, kind, id, version));
            byte[] encrypted = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            byte[] envelope = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, envelope, 0, iv.length);
            System.arraycopy(encrypted, 0, envelope, iv.length, encrypted.length);
            return Base64.getEncoder().encodeToString(envelope);
        } catch (GeneralSecurityException exception) {
            throw unavailable();
        }
    }

    public String decrypt(String owner, String kind, String id, long version, String encrypted) {
        requireAvailable();
        try {
            byte[] envelope = Base64.getDecoder().decode(encrypted);
            if (envelope.length < 28) throw new IllegalArgumentException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, envelope, 0, 12));
            cipher.updateAAD(aad(owner, kind, id, version));
            return new String(cipher.doFinal(envelope, 12, envelope.length - 12), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException exception) {
            throw unavailable();
        }
    }

    private byte[] aad(String owner, String kind, String id, long version) {
        return ("t-link:vault:v1\0" + owner + "\0" + kind + "\0" + id + "\0" + version)
                .getBytes(StandardCharsets.UTF_8);
    }

    private ApiException unavailable() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "VAULT_UNAVAILABLE", "安全云存储暂不可用，请稍后重试。");
    }
}
