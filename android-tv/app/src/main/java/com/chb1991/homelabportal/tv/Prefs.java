package com.chb1991.homelabportal.tv;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Isolated local preferences for the Android TV client.
 * Never hardcodes private LAN IPs or credentials.
 */
public final class Prefs {
    private static final String FILE = "homelab_portal_tv_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_ENTRY_MODE = "entry_mode"; // "tv" (/tv/) or "full" (/)
    private static final String KEY_KEEP_SCREEN_ON = "keep_screen_on";

    private Prefs() {}

    private static SharedPreferences sp(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    public static String getServerUrl(Context ctx) {
        return sp(ctx).getString(KEY_SERVER_URL, "");
    }

    public static void setServerUrl(Context ctx, String normalizedBaseUrl) {
        sp(ctx).edit().putString(KEY_SERVER_URL, normalizedBaseUrl == null ? "" : normalizedBaseUrl).apply();
    }

    public static String getEntryMode(Context ctx) {
        String m = sp(ctx).getString(KEY_ENTRY_MODE, "tv");
        return "full".equals(m) ? "full" : "tv";
    }

    public static void setEntryMode(Context ctx, String mode) {
        sp(ctx).edit().putString(KEY_ENTRY_MODE, "full".equals(mode) ? "full" : "tv").apply();
    }

    /**
     * Keep screen on is OFF by default to prevent burn-in and excess power draw.
     */
    public static boolean isKeepScreenOn(Context ctx) {
        return sp(ctx).getBoolean(KEY_KEEP_SCREEN_ON, false);
    }

    public static void setKeepScreenOn(Context ctx, boolean on) {
        sp(ctx).edit().putBoolean(KEY_KEEP_SCREEN_ON, on).apply();
    }

    public static String buildPortalEntryUrl(Context ctx) {
        String base = getServerUrl(ctx);
        if (base == null || base.isEmpty()) return "";
        if ("full".equals(getEntryMode(ctx))) {
            return base + "/";
        }
        return base + "/tv/";
    }
}
