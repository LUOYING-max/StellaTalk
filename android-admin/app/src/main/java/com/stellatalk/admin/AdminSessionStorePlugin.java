package com.stellatalk.admin;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** Stores only an opaque device-session record; it never logs or interprets its contents. */
@CapacitorPlugin(name = "AdminSessionStore")
public final class AdminSessionStorePlugin extends Plugin {
    private static final String KEY_ALIAS = "com.stellatalk.admin.device-session.v1";
    private static final String PREFERENCES = "admin_device_session";
    private static final String RECORD = "encrypted_session_v1";
    private static final int MAX_BYTES = 16 * 1024;
    private static final byte[] AAD = "T-link:admin-device-session:v1".getBytes(StandardCharsets.UTF_8);

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static SecretKey encryptionKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        if (!create) throw new IllegalStateException("device key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(false)
            .build());
        return generator.generateKey();
    }

    private void clearStoredSession() throws Exception {
        if (!preferences().edit().clear().commit()) throw new IllegalStateException("clear failed");
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
    }

    @PluginMethod
    public synchronized void read(PluginCall call) {
        try {
            String serialized = preferences().getString(RECORD, null);
            if (serialized == null) {
                call.resolve(new JSObject());
                return;
            }
            if (serialized.length() > 32 * 1024) throw new IllegalStateException("invalid record");
            JSONObject record = new JSONObject(serialized);
            if (record.getInt("version") != 1) throw new IllegalStateException("invalid record");
            byte[] iv = Base64.decode(record.getString("iv"), Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(record.getString("ciphertext"), Base64.NO_WRAP);
            if (iv.length != 12 || ciphertext.length <= 16 || ciphertext.length > MAX_BYTES + 16)
                throw new IllegalStateException("invalid record");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, encryptionKey(false), new GCMParameterSpec(128, iv));
            cipher.updateAAD(AAD);
            byte[] plaintext = cipher.doFinal(ciphertext);
            if (plaintext.length == 0 || plaintext.length > MAX_BYTES)
                throw new IllegalStateException("invalid record");
            JSObject result = new JSObject();
            result.put("value", new String(plaintext, StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (Exception ignored) {
            // Corrupt data and invalidated device keys cannot restore an administrator identity.
            try {
                clearStoredSession();
                call.resolve(new JSObject());
            } catch (Exception cleanupFailure) {
                call.reject("本机后台登录信息无法恢复，请重新登录。");
            }
        }
    }

    @PluginMethod
    public synchronized void write(PluginCall call) {
        try {
            String value = call.getString("value");
            if (value == null || value.isEmpty()) throw new IllegalArgumentException("invalid value");
            byte[] plaintext = value.getBytes(StandardCharsets.UTF_8);
            if (plaintext.length > MAX_BYTES) throw new IllegalArgumentException("invalid value");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            // AndroidKeyStore generates a new random IV for every encryption.
            cipher.init(Cipher.ENCRYPT_MODE, encryptionKey(true));
            cipher.updateAAD(AAD);
            byte[] ciphertext = cipher.doFinal(plaintext);
            JSONObject record = new JSONObject();
            record.put("version", 1);
            record.put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
            record.put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
            if (!preferences().edit().putString(RECORD, record.toString()).commit())
                throw new IllegalStateException("write failed");
            call.resolve();
        } catch (Exception ignored) {
            call.reject("本机后台登录信息保存失败，请重试。");
        }
    }

    @PluginMethod
    public synchronized void clear(PluginCall call) {
        try {
            clearStoredSession();
            call.resolve();
        } catch (Exception ignored) {
            call.reject("本机后台登录信息清除失败，请重试。");
        }
    }
}
