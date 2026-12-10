package app.forma.personalfinance;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class PingStorage {
    private static final String TAG = "FormaPingStorage";
    private static final String PREFS = "forma_bank_ping_prefs";
    private static final String KEY_QUEUE = "pending_pings_json";
    private static final String KEY_ALLOWED_PACKAGES = "allowed_packages_json";
    private static final String KEY_MAC_URL = "mac_server_url";
    private static final String KEY_TOKEN = "bearer_token";
    private static final String KEY_AUTO_SYNC = "auto_sync_to_mac";
    private static final String KEY_ENABLED = "listener_enabled";
    private static final int MAX_QUEUE = 200;

    private static final ExecutorService NETWORK_EXECUTOR = Executors.newSingleThreadExecutor();

    public static final String[] DEFAULT_PACKAGES = new String[] {
        "com.barclays.android.barclaysmobilebanking",
        "com.uphold.wallet",
        "com.capitalone.uk.mobile",
        "com.konylabs.capitalone",
        "com.zable.app",
        "uk.co.zable",
        "com.google.android.apps.walletnfcrel"
    };

    private PingStorage() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static synchronized boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, true);
    }

    public static synchronized Set<String> getAllowedPackages(Context ctx) {
        String raw = prefs(ctx).getString(KEY_ALLOWED_PACKAGES, null);
        Set<String> out = new HashSet<>();
        if (raw == null) {
            out.addAll(Arrays.asList(DEFAULT_PACKAGES));
            return out;
        }
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String pkg = arr.optString(i, "").trim();
                if (!pkg.isEmpty()) out.add(pkg);
            }
        } catch (Exception e) {
            out.addAll(Arrays.asList(DEFAULT_PACKAGES));
        }
        return out;
    }

    public static synchronized JSONObject getConfig(Context ctx) {
        SharedPreferences p = prefs(ctx);
        JSONObject obj = new JSONObject();
        try {
            obj.put("enabled", p.getBoolean(KEY_ENABLED, true));
            obj.put("macServerUrl", p.getString(KEY_MAC_URL, ""));
            obj.put("bearerToken", p.getString(KEY_TOKEN, ""));
            obj.put("autoSyncToMac", p.getBoolean(KEY_AUTO_SYNC, false));
            JSONArray pkgs = new JSONArray();
            for (String pkg : getAllowedPackages(ctx)) {
                pkgs.put(pkg);
            }
            obj.put("allowedPackages", pkgs);
        } catch (Exception ignored) {}
        return obj;
    }

    public static synchronized void saveConfig(Context ctx, JSONObject cfg) {
        SharedPreferences.Editor editor = prefs(ctx).edit();
        if (cfg.has("enabled")) {
            editor.putBoolean(KEY_ENABLED, cfg.optBoolean("enabled", true));
        }
        if (cfg.has("macServerUrl")) {
            editor.putString(KEY_MAC_URL, cfg.optString("macServerUrl", "").trim());
        }
        if (cfg.has("bearerToken")) {
            editor.putString(KEY_TOKEN, cfg.optString("bearerToken", "").trim());
        }
        if (cfg.has("autoSyncToMac")) {
            editor.putBoolean(KEY_AUTO_SYNC, cfg.optBoolean("autoSyncToMac", false));
        }
        if (cfg.has("allowedPackages")) {
            JSONArray arr = cfg.optJSONArray("allowedPackages");
            if (arr != null) {
                editor.putString(KEY_ALLOWED_PACKAGES, arr.toString());
            }
        }
        editor.apply();
    }

    public static synchronized JSONArray getPendingPings(Context ctx) {
        String raw = prefs(ctx).getString(KEY_QUEUE, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static synchronized void enqueuePing(Context ctx, JSONObject ping) {
        JSONArray existing = getPendingPings(ctx);
        JSONArray next = new JSONArray();
        next.put(ping);
        for (int i = 0; i < existing.length() && next.length() < MAX_QUEUE; i++) {
            next.put(existing.opt(i));
        }
        prefs(ctx).edit().putString(KEY_QUEUE, next.toString()).apply();
    }

    public static synchronized int clearPendingPings(Context ctx, Set<String> ids) {
        JSONArray existing = getPendingPings(ctx);
        JSONArray remaining = new JSONArray();
        for (int i = 0; i < existing.length(); i++) {
            JSONObject item = existing.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "");
            if (!ids.contains(id)) {
                remaining.put(item);
            }
        }
        prefs(ctx).edit().putString(KEY_QUEUE, remaining.toString()).apply();
        return remaining.length();
    }

    public static void forwardToMacAsync(Context ctx, JSONObject ping) {
        SharedPreferences p = prefs(ctx);
        boolean autoSync = p.getBoolean(KEY_AUTO_SYNC, false);
        String baseUrl = p.getString(KEY_MAC_URL, "").trim();
        String token = p.getString(KEY_TOKEN, "").trim();
        if (!autoSync || baseUrl.isEmpty() || token.isEmpty()) {
            return;
        }
        final String endpoint = baseUrl.replaceAll("/+$", "") + "/api/ingest/ping";
        final String payload = ping.toString();

        NETWORK_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(endpoint);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                conn.setRequestProperty("Authorization", "Bearer " + token);

                byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                int code = conn.getResponseCode();
                Log.d(TAG, "Mac ping sync HTTP " + code);
            } catch (Exception e) {
                Log.w(TAG, "Mac ping sync failed (saved locally): " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
