package app.forma.personalfinance;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;

public class FormaNotificationListener extends NotificationListenerService {
    private static final String TAG = "FormaNotifListener";

    private static String isoNow(long millis) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(millis > 0 ? millis : System.currentTimeMillis()));
    }

    private String resolveAppLabel(String packageName) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(packageName, 0);
            CharSequence label = pm.getApplicationLabel(info);
            return label != null ? label.toString() : packageName;
        } catch (Exception e) {
            return packageName;
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        if (!PingStorage.isEnabled(this)) return;

        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;

        Notification notification = sbn.getNotification();
        if (notification == null) return;

        // Skip ongoing notifications (e.g., persistent music/VPN) and group summaries
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

        Set<String> allowed = PingStorage.getAllowedPackages(this);
        if (!allowed.contains(pkg)) return;

        Bundle extras = notification.extras;
        if (extras == null) return;

        CharSequence titleSeq = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence bigTextSeq = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence textSeq = extras.getCharSequence(Notification.EXTRA_TEXT);

        String title = titleSeq != null ? titleSeq.toString().trim() : "";
        String body = bigTextSeq != null && bigTextSeq.length() > 0
            ? bigTextSeq.toString().trim()
            : (textSeq != null ? textSeq.toString().trim() : "");

        if (title.isEmpty() && body.isEmpty()) return;

        try {
            JSONObject ping = new JSONObject();
            ping.put("id", "ping_" + UUID.randomUUID().toString());
            ping.put("source", "android_native");
            ping.put("packageName", pkg);
            ping.put("appLabel", resolveAppLabel(pkg));
            ping.put("title", title);
            ping.put("body", body);
            ping.put("timestamp", isoNow(sbn.getPostTime()));

            PingStorage.enqueuePing(this, ping);
            BankPingPlugin.emitLivePing(ping);
            PingStorage.forwardToMacAsync(this, ping);
            Log.d(TAG, "Captured bank ping from " + pkg);
        } catch (Exception e) {
            Log.e(TAG, "Failed capturing bank ping", e);
        }
    }
}
