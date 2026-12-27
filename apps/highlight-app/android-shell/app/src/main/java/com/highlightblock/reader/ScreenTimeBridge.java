package com.highlightblock.reader;

import android.app.Activity;
import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashSet;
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
                // 单次最多查 8 天，防止一次拉取过大导致 OOM
                if (endMs - startMs > 8L * 86400000L) startMs = endMs - 8L * 86400000L;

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
