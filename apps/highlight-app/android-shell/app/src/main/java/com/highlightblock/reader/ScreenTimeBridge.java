package com.highlightblock.reader;

import android.app.Activity;
import android.app.AppOpsManager;
import android.app.usage.NetworkStats;
import android.app.usage.NetworkStatsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 屏幕时长原生桥（v3.2 新增，零第三方依赖）：
 * 负责「只读地」向 Android UsageStatsManager 要原始事件流，并把计算交给 Web 端
 * src/screentime.js 的纯函数引擎（算法单测可覆盖、口径只有一份）。
 *
 * 支持的方法（由 SnapshotBridge.call 分发过来）：
 *   usagePermission     → { granted, manufacturer, model, sdkInt, xiaomi }
 *   openUsagePermission → { opened, target }  跳系统「使用情况访问权限」设置页
 *   openXiaomiScreenTime→ { opened, target }  优先尝试小米「屏幕使用时长」，再退到数字健康/授权页
 *   queryUsageEvents    → { found:true, granted:true, count, bytes, token, startMs, endMs, truncated, inline? }
 *                         正文放 LocalServer /__hlb/usage.json（JSON：{events:[[ts,type,pkg]], labels:{pkg:中文名}}），
 *                         避免大字符串走 evaluateJavascript；LocalServer 不可用时才内联在 meta 里返回。
 *
 * 隐私红线：
 *   - 只读事件时间戳/类型/包名与中文应用名，不读通知正文、不读输入内容、不联网上传；
 *   - 结果只缓存在内存 byte[]（本机 127.0.0.1 提供一次 fetch），不落外部存储。
 */
public class ScreenTimeBridge {
    private final Activity act;
    private final SnapshotBridge host;
    private final LocalServer server;
    private final Map<String, String> labelCache = new HashMap<>();

    public ScreenTimeBridge(Activity act, SnapshotBridge host, LocalServer server) {
        this.act = act;
        this.host = host;
        this.server = server;
    }

    /** @return true 表示该方法属于本桥并已处理 */
    public boolean handleCall(String method, String paramsJson, String cbId) {
        try {
            if ("usagePermission".equals(method)) {
                host.resolve(cbId, true, permissionJson().toString());
                return true;
            }
            if ("openUsagePermission".equals(method)) {
                openUsagePermissionAsync(cbId);
                return true;
            }
            if ("openXiaomiScreenTime".equals(method)) {
                openXiaomiScreenTimeAsync(cbId);
                return true;
            }
            if ("queryUsageEvents".equals(method)) {
                queryUsageEventsAsync(paramsJson, cbId);
                return true;
            }
            if ("queryDailyUsage".equals(method)) {
                queryDailyUsageAsync(paramsJson, cbId);
                return true;
            }
            if ("queryNetworkStats".equals(method)) {
                queryNetworkStatsAsync(paramsJson, cbId);
                return true;
            }
            if ("openNetworkUsage".equals(method)) {
                openNetworkUsageAsync(cbId);
                return true;
            }
        } catch (Throwable t) {
            host.resolve(cbId, false, t.getClass().getSimpleName() + ":" + t.getMessage());
            return true;
        }
        return false;
    }

    private Context appCtx() {
        return act.getApplicationContext();
    }

    /** 使用情况访问权限（特殊访问权限，不走运行时弹窗） */
    public boolean hasUsagePermission() {
        try {
            AppOpsManager ops = (AppOpsManager) appCtx().getSystemService(Context.APP_OPS_SERVICE);
            if (ops != null) {
                int mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), act.getPackageName());
                if (mode == AppOpsManager.MODE_ALLOWED) return true;
                // 部分 ROM 默认 MODE_DEFAULT（未显式允许）→ 返回 false，让 UI 引导开启
                if (mode == AppOpsManager.MODE_IGNORED || mode == AppOpsManager.MODE_ERRORED) return false;
            }
            // 兜底探测：能查到近 1 小时非空 usage stats 说明已授权
            UsageStatsManager usm = (UsageStatsManager) appCtx().getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm != null) {
                long now = System.currentTimeMillis();
                return usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 3600000L, now) != null
                        && !usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 3600000L, now).isEmpty();
            }
        } catch (Throwable ignored) {
        }
        return false;
    }

    private JSONObject permissionJson() {
        String man = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
        String m = man.toLowerCase();
        boolean xiaomi = m.contains("xiaomi") || m.contains("redmi");
        JSONObject o = new JSONObject();
        try {
            o.put("granted", hasUsagePermission())
                    .put("manufacturer", man)
                    .put("model", Build.MODEL == null ? "" : Build.MODEL)
                    .put("sdkInt", Build.VERSION.SDK_INT)
                    .put("xiaomi", xiaomi);
        } catch (Throwable ignored) {
        }
        return o;
    }

    /* ------------------------------------------------------ 跳转系统页面 */

    private boolean tryLaunch(Intent i) {
        if (i == null) return false;
        final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
        final boolean[] ok = new boolean[1];
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        act.runOnUiThread(() -> {
            try { act.startActivity(i); ok[0] = true; }
            catch (Throwable t) { ok[0] = false; }
            latch.countDown();
        });
        try {
            latch.await(1200, java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return ok[0];
    }

    private void openUsagePermissionAsync(String cbId) {
        new Thread(() -> {
            String target = "usage-access";
            boolean ok = tryLaunch(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
            if (!ok) {
                ok = tryLaunch(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + act.getPackageName())));
                if (ok) target = "app-details";
            }
            host.resolve(cbId, true, kv("opened", ok, "target", target));
        }, "hlb-open-usage-access").start();
    }

    private void openXiaomiScreenTimeAsync(String cbId) {
        new Thread(() -> {
            String target = "failed";
            boolean ok = false;
            ComponentName[] explicit = new ComponentName[] {
                new ComponentName("com.xiaomi.misettings", "com.xiaomi.misettings.usagestats.UsageStatsMainActivity"),
                new ComponentName("com.android.settings", "com.android.settings.UsageStatsMainActivity"),
            };
            String[] targets = { "xiaomi-screentime", "settings-screentime" };
            for (int k = 0; k < explicit.length && !ok; k++) {
                Intent i = new Intent(Intent.ACTION_MAIN);
                i.setComponent(explicit[k]);
                if (tryLaunch(i)) { ok = true; target = targets[k]; }
            }
            if (!ok) {
                String[] pkgs = { "com.google.android.apps.wellbeing", "com.miui.securitycenter" };
                String[] pTargets = { "digital-wellbeing", "miui-security" };
                for (int p = 0; p < pkgs.length && !ok; p++) {
                    try {
                        Intent li = appCtx().getPackageManager().getLaunchIntentForPackage(pkgs[p]);
                        if (tryLaunch(li)) { ok = true; target = pTargets[p]; }
                    } catch (Throwable ignored) {
                    }
                }
            }
            if (!ok && tryLaunch(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))) {
                ok = true;
                target = "usage-access";
            }
            host.resolve(cbId, true, kv("opened", ok, "target", target));
        }, "hlb-open-screentime").start();
    }

    /* ------------------------------------------------------ 读取 UsageEvents */

    private static boolean isWantedType(int type) {
        // 只取核心状态事件：1 ACTIVITY_RESUMED（type 2 PAUSED 算法不使用，直接不读省一半体积）、15/16 屏幕、17/18 锁屏、23 兜底
        return type == 1 || type == 15 || type == 16 || type == 17 || type == 18 || type == 23;
    }

    private void queryUsageEventsAsync(String paramsJson, String cbId) {
        new Thread(() -> {
            try {
                if (!hasUsagePermission()) {
                    host.resolve(cbId, true, kv("found", false, "granted", false, "reason", "no-permission"));
                    return;
                }
                JSONObject p = safeParse(paramsJson);
                long now = System.currentTimeMillis();
                long endMs = p.optLong("endMs", now);
                long startMs = p.optLong("startMs", now - 24 * 3600000L);
                if (endMs <= 0 || endMs > now + 5 * 60000L) endMs = now;
                if (startMs <= 0 || startMs >= endMs) startMs = endMs - 24 * 3600000L;
                // 单次最多查 32 天（JS 桥已按 48h 分块串行拉取），避免 30 天同步被截断
                if (endMs - startMs > 32L * 86400000L) startMs = endMs - 32L * 86400000L;

                UsageStatsManager usm = (UsageStatsManager) appCtx().getSystemService(Context.USAGE_STATS_SERVICE);
                if (usm == null) {
                    host.resolve(cbId, true, kv("found", false, "reason", "no-service"));
                    return;
                }

                final int MAX_EVENTS = 60000;
                JSONArray arr = new JSONArray();
                Set<String> pkgs = new LinkedHashSet<>();
                UsageEvents ev = usm.queryEvents(startMs, endMs);
                UsageEvents.Event e = new UsageEvents.Event();
                int count = 0;
                boolean truncated = false;
                while (ev != null && ev.hasNextEvent()) {
                    if (!ev.getNextEvent(e)) break;
                    int tp = e.getEventType();
                    if (!isWantedType(tp)) continue;
                    long t = e.getTimeStamp();
                    if (t < startMs || t > endMs) continue;
                    String pkg = e.getPackageName() != null ? e.getPackageName() : "";
                    if (count >= MAX_EVENTS) { truncated = true; break; }
                    arr.put(new JSONArray().put(t).put(tp).put(pkg));
                    if (tp == 1 && !pkg.isEmpty()) pkgs.add(pkg);
                    count++;
                }

                JSONObject labels = new JSONObject();
                synchronized (labelCache) {
                    int checked = 0;
                    for (String pkg : pkgs) {
                        if (checked++ > 180) break;
                        String label = labelCache.get(pkg);
                        if (label == null) {
                            label = resolveLabel(pkg);
                            if (label != null) labelCache.put(pkg, label);
                        }
                        if (label != null) labels.put(pkg, label);
                    }
                }

                JSONObject body = new JSONObject();
                body.put("events", arr);
                body.put("labels", labels);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                String token = String.valueOf(System.nanoTime());

                JSONObject meta = new JSONObject();
                try {
                    meta.put("found", true)
                            .put("granted", true)
                            .put("count", count)
                            .put("bytes", bytes.length)
                            .put("token", token)
                            .put("startMs", startMs)
                            .put("endMs", endMs)
                            .put("truncated", truncated)
                            .put("inline", server == null);
                } catch (Throwable ignored) {
                }
                if (server != null) {
                    server.setUsage(bytes);
                } else {
                    // 本地 http 起不来时的兜底：直接随桥回传正文
                    try { meta.put("body", body); } catch (Throwable ignored) {}
                }
                host.resolve(cbId, true, meta.toString());
            } catch (Throwable t) {
                host.resolve(cbId, false, t.getClass().getSimpleName() + ":" + t.getMessage());
            }
        }, "hlb-usage-events").start();
    }

    /* ------------------------------------------------------ 按日聚合时长 / 流量 / 系统流量页 */

    private void openNetworkUsageAsync(String cbId) {
        new Thread(() -> {
            boolean ok = tryLaunch(new Intent(Settings.ACTION_DATA_USAGE_SETTINGS));
            if (!ok) ok = tryLaunch(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
            host.resolve(cbId, true, kv("opened", ok));
        }, "hlb-open-net-usage").start();
    }

    /**
     * 最近 N 天按自然日聚合的总前台时长（UsageStatsManager.INTERVAL_DAILY）：
     * 解决 HyperOS 只保留约 24 小时原始事件导致第 2–30 天没有明细的问题。
     * 正文 {days:{'YYYY-MM-DD':ms}} 放 LocalServer /__hlb/daily-usage.json。
     */
    private void queryDailyUsageAsync(String paramsJson, String cbId) {
        new Thread(() -> {
            try {
                if (!hasUsagePermission()) {
                    host.resolve(cbId, true, kv("found", false, "granted", false, "reason", "no-permission"));
                    return;
                }
                UsageStatsManager usm = (UsageStatsManager) appCtx().getSystemService(Context.USAGE_STATS_SERVICE);
                if (usm == null) {
                    host.resolve(cbId, true, kv("found", false, "granted", true, "reason", "no-service"));
                    return;
                }
                JSONObject p = safeParse(paramsJson);
                int days = Math.max(1, Math.min(60, p.optInt("days", 30)));
                long now = System.currentTimeMillis();
                Calendar c = Calendar.getInstance();
                c.set(Calendar.HOUR_OF_DAY, 0);
                c.set(Calendar.MINUTE, 0);
                c.set(Calendar.SECOND, 0);
                c.set(Calendar.MILLISECOND, 0);
                long todayStart = c.getTimeInMillis();
                long startMs = todayStart - (long) (days - 1) * 86400000L;

                Map<String, Long> dayMap = new HashMap<>();
                SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
                String selfPkg = act.getPackageName();
                // 按自然日逐日查询：避免一次 30 天查询在多端（尤其 HyperOS）把跨天桶汇总到单一 firstTimeStamp 导致部分日期全空
                for (int i = 0; i < days; i++) {
                    long dayStart = startMs + (long) i * 86400000L;
                    long dayEnd = Math.min(now, dayStart + 86400000L);
                    if (dayEnd <= dayStart) continue;
                    List<UsageStats> list = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, dayStart, dayEnd);
                    long sum = 0L;
                    if (list != null) {
                        for (UsageStats s : list) {
                            if (s == null) continue;
                            String pkg = s.getPackageName();
                            if (pkg == null || pkg.equals(selfPkg)) continue;
                            // 只累加与当天时间窗有交集的桶，防止跨天边界重复计入
                            long lastT = s.getLastTimeStamp();
                            long firstT = s.getFirstTimeStamp();
                            if (lastT <= dayStart || firstT >= dayEnd) continue;
                            long ms = s.getTotalTimeInForeground();
                            if (ms > 0) sum += ms;
                        }
                    }
                    if (sum > 0) dayMap.put(fmt.format(new Date(dayStart)), sum);
                }

                JSONObject dayObj = new JSONObject();
                for (Map.Entry<String, Long> e : dayMap.entrySet()) dayObj.put(e.getKey(), e.getValue());
                JSONObject body = new JSONObject();
                body.put("days", dayObj);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                String token = String.valueOf(System.nanoTime());
                JSONObject meta = new JSONObject();
                try {
                    meta.put("found", true).put("granted", true).put("count", dayMap.size())
                            .put("token", token).put("startMs", startMs).put("endMs", now)
                            .put("bytes", bytes.length).put("inline", server == null);
                } catch (Throwable ignored) {
                }
                if (server != null) server.setDailyUsage(bytes);
                // 30 天聚合 JSON 体积很小（约 1KB），始终内联返回 body，省掉一次本地 HTTP 拉取及失败静默
                try { meta.put("body", body); } catch (Throwable ignored) {}
                host.resolve(cbId, true, meta.toString());
            } catch (Throwable t) {
                host.resolve(cbId, false, t.getClass().getSimpleName() + ":" + t.getMessage());
            }
        }, "hlb-daily-usage").start();
    }

    /**
     * 最近 N 天蜂窝流量（TYPE_MOBILE）与辅助 Wi-Fi（TYPE_WIFI）的每日上下行字节。
     * 使用 NetworkStatsManager.querySummaryForDevice，与屏幕时长共用使用情况访问权限。
     * 正文 {days:{...}, wifiDays:{...}} 放 LocalServer /__hlb/net.json。
     */
    private void queryNetworkStatsAsync(String paramsJson, String cbId) {
        new Thread(() -> {
            try {
                if (!hasUsagePermission()) {
                    host.resolve(cbId, true, kv("found", false, "granted", false, "reason", "no-permission"));
                    return;
                }
                NetworkStatsManager nsm = (NetworkStatsManager) appCtx().getSystemService(Context.NETWORK_STATS_SERVICE);
                if (nsm == null) {
                    host.resolve(cbId, true, kv("found", false, "granted", true, "reason", "no-service"));
                    return;
                }
                JSONObject p = safeParse(paramsJson);
                int days = Math.max(1, Math.min(90, p.optInt("days", 30)));
                long now = System.currentTimeMillis();
                Calendar c = Calendar.getInstance();
                c.set(Calendar.HOUR_OF_DAY, 0);
                c.set(Calendar.MINUTE, 0);
                c.set(Calendar.SECOND, 0);
                c.set(Calendar.MILLISECOND, 0);
                long todayStart = c.getTimeInMillis();
                SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);

                JSONObject mobile = new JSONObject();
                JSONObject wifi = new JSONObject();
                for (int i = days - 1; i >= 0; i--) {
                    long dayStart = todayStart - (long) i * 86400000L;
                    long dayEnd = i == 0 ? now : Math.min(now, dayStart + 86400000L);
                    if (dayEnd <= dayStart) continue;
                    String key = fmt.format(new Date(dayStart));
                    long mBytes = sumDeviceBytes(nsm, ConnectivityManager.TYPE_MOBILE, dayStart, dayEnd);
                    long wBytes = sumDeviceBytes(nsm, ConnectivityManager.TYPE_WIFI, dayStart, dayEnd);
                    mobile.put(key, mBytes);
                    wifi.put(key, wBytes);
                }

                JSONObject body = new JSONObject();
                body.put("days", mobile);
                body.put("wifiDays", wifi);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                String token = String.valueOf(System.nanoTime());
                JSONObject meta = new JSONObject();
                try {
                    meta.put("found", true).put("granted", true).put("count", mobile.length())
                            .put("token", token).put("bytes", bytes.length).put("inline", server == null);
                } catch (Throwable ignored) {
                }
                if (server != null) server.setNetStats(bytes);
                else {
                    try { meta.put("body", body); } catch (Throwable ignored) {}
                }
                host.resolve(cbId, true, meta.toString());
            } catch (Throwable t) {
                host.resolve(cbId, false, t.getClass().getSimpleName() + ":" + t.getMessage());
            }
        }, "hlb-network-stats").start();
    }

    private long sumDeviceBytes(NetworkStatsManager nsm, int type, long startMs, long endMs) {
        long total = 0L;
        try {
            NetworkStats.Bucket b = nsm.querySummaryForDevice(type, null, startMs, endMs);
            if (b != null) {
                long rx = b.getRxBytes();
                long tx = b.getTxBytes();
                if (rx > 0) total += rx;
                if (tx > 0) total += tx;
            }
        } catch (Throwable ignored) {
        }
        return total;
    }

    private String resolveLabel(String pkg) {
        try {
            PackageManager pm = appCtx().getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            CharSequence cs = pm.getApplicationLabel(ai);
            if (cs != null && cs.toString().trim().length() > 0) return cs.toString().trim();
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static String kv(Object... pairs) {
        try {
            JSONObject o = new JSONObject();
            for (int i = 0; i + 1 < pairs.length; i += 2) {
                o.put(String.valueOf(pairs[i]), pairs[i + 1]);
            }
            return o.toString();
        } catch (Throwable t) {
            return "{}";
        }
    }

    private static JSONObject safeParse(String s) {
        try {
            return s == null || s.trim().isEmpty() ? new JSONObject() : new JSONObject(s);
        } catch (Throwable t) {
            return new JSONObject();
        }
    }
}
