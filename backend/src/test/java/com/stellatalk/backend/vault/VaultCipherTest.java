package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;

import com.stellatalk.backend.common.ApiException;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class VaultCipherTest {
    static final String KEY = Base64.getEncoder().encodeToString(new byte[32]);
    private VaultCipher cipher() { return new VaultCipher(KEY, new MockEnvironment()); }

    @Test void encryptsWithFreshIvAndAuthenticatesIdentityAndVersion() {
        VaultCipher cipher = cipher();
        String secret = "{\"apiKey\":\"test-key-private\",\"memory\":\"私密记忆\"}";
        String first = cipher.encrypt("owner-a", "connection", "entry", 1, secret);
        String second = cipher.encrypt("owner-a", "connection", "entry", 1, secret);
        assertNotEquals(first, second);
        assertFalse(first.contains("test-key-private"));
        assertEquals(secret, cipher.decrypt("owner-a", "connection", "entry", 1, first));
        assertThrows(ApiException.class, () -> cipher.decrypt("owner-b", "connection", "entry", 1, first));
        assertThrows(ApiException.class, () -> cipher.decrypt("owner-a", "persona", "entry", 1, first));
        assertThrows(ApiException.class, () -> cipher.decrypt("owner-a", "connection", "other", 1, first));
        assertThrows(ApiException.class, () -> cipher.decrypt("owner-a", "connection", "entry", 2, first));
        byte[] modified = Base64.getDecoder().decode(first);
        modified[modified.length - 1] ^= 1;
        assertThrows(ApiException.class, () -> cipher.decrypt("owner-a", "connection", "entry", 1,
                Base64.getEncoder().encodeToString(modified)));
        VaultCipher wrongKey = new VaultCipher(Base64.getEncoder().encodeToString("x".repeat(32).getBytes()), new MockEnvironment());
        assertThrows(ApiException.class, () -> wrongKey.decrypt("owner-a", "connection", "entry", 1, first));
    }

    @Test void unavailableLocalKeyNeverFallsBackToPlaintext() {
        for (String key : new String[] {"", "invalid-private-value", Base64.getEncoder().encodeToString(new byte[16])}) {
            VaultCipher cipher = new VaultCipher(key, new MockEnvironment());
            cipher.validateProductionKey();
            ApiException error = assertThrows(ApiException.class, cipher::requireAvailable);
            assertEquals("VAULT_UNAVAILABLE", error.getCode());
            assertFalse(error.getMessage().contains("private-value"));
        }
    }

    @Test void productionFailsClosedWithoutAnEncryptionKey() {
        MockEnvironment production = new MockEnvironment();
        production.setActiveProfiles("prod");
        assertThrows(IllegalStateException.class, () -> new VaultCipher("", production).validateProductionKey());
        assertDoesNotThrow(() -> new VaultCipher(KEY, production).validateProductionKey());
    }
}
