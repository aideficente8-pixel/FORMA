package app.forma.personalfinance;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;

@CapacitorPlugin(name = "BankPing")
public class BankPingPlugin extends Plugin {
    private static volatile BankPingPlugin activeInstance;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void emitLivePing(JSONObject ping) {
        BankPingPlugin instance = activeInstance;
        if (instance == null || ping == null) return;
        try {
            JSObject payload = JSObject.fromJSONObject(ping);
            instance.notifyListeners("bankPingReceived", payload, true);
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void isNotificationAccessEnabled(PluginCall call) {
        String enabledListeners = Settings.Secure.getString(
            getContext().getContentResolver(),
            "enabled_notification_listeners"
        );
        String pkg = getContext().getPackageName();
        boolean enabled = enabledListeners != null && enabledListeners.contains(pkg);
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationAccessSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Impossibile aprire le impostazioni notifiche: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getPendingPings(PluginCall call) {
        try {
            JSONArray raw = PingStorage.getPendingPings(getContext());
            JSArray list = new JSArray();
            for (int i = 0; i < raw.length(); i++) {
                JSONObject item = raw.optJSONObject(i);
                if (item != null) {
                    list.put(JSObject.fromJSONObject(item));
                }
            }
            JSObject ret = new JSObject();
            ret.put("pings", list);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Errore lettura coda ping: " + e.getMessage());
        }
    }

    @PluginMethod
    public void clearPendingPings(PluginCall call) {
        JSArray idsArr = call.getArray("ids");
        Set<String> ids = new HashSet<>();
        if (idsArr != null) {
            for (int i = 0; i < idsArr.length(); i++) {
                String id = idsArr.optString(i, "").trim();
                if (!id.isEmpty()) ids.add(id);
            }
        }
        int remaining = PingStorage.clearPendingPings(getContext(), ids);
        JSObject ret = new JSObject();
        ret.put("remaining", remaining);
        call.resolve(ret);
    }

    @PluginMethod
    public void getConfig(PluginCall call) {
        try {
            JSONObject cfg = PingStorage.getConfig(getContext());
            call.resolve(JSObject.fromJSONObject(cfg));
        } catch (Exception e) {
            call.reject("Errore lettura configurazione: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        try {
            PingStorage.saveConfig(getContext(), call.getData());
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Errore salvataggio configurazione: " + e.getMessage());
        }
    }

    @PluginMethod
    public void simulateNativePing(PluginCall call) {
        try {
            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject ping = new JSONObject();
            ping.put("id", "ping_" + UUID.randomUUID().toString());
            ping.put("source", "android_native");
            ping.put("packageName", call.getString("packageName", "com.barclays.android.barclaysmobilebanking"));
            ping.put("title", call.getString("title", "Pagamento carta"));
            ping.put("body", call.getString("body", "Hai speso £12.50 presso Pret A Manger"));
            ping.put("timestamp", sdf.format(new Date()));

            PingStorage.forwardToMacAsync(getContext(), ping);

            JSObject ret = new JSObject();
            ret.put("ping", JSObject.fromJSONObject(ping));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Simulazione fallita: " + e.getMessage());
        }
    }
}
