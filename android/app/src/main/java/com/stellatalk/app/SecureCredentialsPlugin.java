package com.stellatalk.app;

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

@CapacitorPlugin(name = "SecureCredentials")
public class SecureCredentialsPlugin extends Plugin {
    private static final String KEY_ALIAS = "stellatalk.credentials.v1";
    private static final String PREFERENCES = "stellatalk_secure_credentials";

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private String reference(PluginCall call) throws Exception {
        String ref = call.getString("ref");
        if (ref == null || ref.isEmpty() || ref.length() > 200) throw new Exception("invalid reference");
        return ref;
    }

    private static SecretKey encryptionKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        if (!create) throw new Exception("device key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(false)
            .build());
        return generator.generateKey();
    }

    /** Read on-device credentials without an Activity or a JavaScript bridge. */
    static String readValue(Context context, String ref) throws Exception {
        if (ref == null || ref.isEmpty() || ref.length() > 200) throw new Exception("invalid reference");
        String serialized = context.getApplicationContext()
            .getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(ref, null);
        if (serialized == null) return null;
        if (serialized.length() > 100000) throw new Exception("invalid record");
        JSONObject record = new JSONObject(serialized);
        if (record.getInt("version") != 1) throw new Exception("invalid record");
        byte[] iv = Base64.decode(record.getString("iv"), Base64.NO_WRAP);
        if (iv.length != 12) throw new Exception("invalid iv");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, encryptionKey(false), new GCMParameterSpec(128, iv));
        cipher.updateAAD(ref.getBytes(StandardCharsets.UTF_8));
        String value = new String(cipher.doFinal(Base64.decode(record.getString("ciphertext"), Base64.NO_WRAP)), StandardCharsets.UTF_8);
        if (value.isEmpty() || value.length() > 16384) throw new Exception("invalid credential");
        return value;
    }

    @PluginMethod
    public synchronized void set(PluginCall call) {
        try {
            String ref = reference(call);
            String value = call.getString("value");
            if (value == null || value.trim().isEmpty() || value.length() > 16384) throw new Exception("invalid credential");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, encryptionKey(true));
            cipher.updateAAD(ref.getBytes(StandardCharsets.UTF_8));
            byte[] ciphertext = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            JSONObject record = new JSONObject();
            record.put("version", 1);
            record.put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
            record.put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
            if (!preferences().edit().putString(ref, record.toString()).commit()) throw new Exception("write failed");
            call.resolve();
        } catch (Exception ignored) {
            call.reject("本机凭据保存失败，请重新输入 Key 后重试。");
        }
    }

    @PluginMethod
    public synchronized void get(PluginCall call) {
        try {
            String ref = reference(call);
            String value = readValue(getContext(), ref);
            JSObject result = new JSObject();
            if (value != null) result.put("value", value);
            call.resolve(result);
        } catch (Exception ignored) {
            call.reject("本机凭据无法恢复，请重新输入一次 API Key。");
        }
    }

    @PluginMethod
    public synchronized void remove(PluginCall call) {
        try {
            if (!preferences().edit().remove(reference(call)).commit()) throw new Exception("delete failed");
            call.resolve();
        } catch (Exception ignored) {
            call.reject("本机凭据删除失败，请重试。");
        }
    }

    @PluginMethod
    public synchronized void clear(PluginCall call) {
        try {
            if (!preferences().edit().clear().commit()) throw new Exception("clear failed");
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
            call.resolve();
        } catch (Exception ignored) {
            call.reject("本机凭据清除失败，请重试。");
        }
    }
}
