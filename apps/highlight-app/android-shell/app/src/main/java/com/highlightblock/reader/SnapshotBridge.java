package com.highlightblock.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * JS ↔ 原生桥。JS 侧实现见 app/src/native-bridge.js，包装成 Capacitor 风格的 Promise API：
 *   Snapshot.getState()      → {authorized, dirName, uri}
 *   Snapshot.pickDirectory() → {dirName}           取消 → reject('canceled')
 *   Snapshot.loadSnapshot()  → {found, name, size, token}  （正文由 /__hlb/snapshot.json 取）
 *   Snapshot.clearDirectory()→ {}                  取消持久化授权
 *   Bars.setColor(hex, dark) → 状态栏/导航栏染色
 *
 * 关键约定：
 *   - 原生只回"元信息"，2MB+ 的正文走 LocalServer 的 /__hlb/snapshot.json；
 *   - 目录授权用 SAF（ACTION_OPEN_DOCUMENT_TREE）+ takePersistableUriPermission，
 *     重启 App 依然有效 → 这是"选一次、以后自动扫描"的基础；
 *   - 全流程只读：绝不 openOutputStream / 不写仓库任何文件。
 */
public class SnapshotBridge {
    public static final int REQ_PICK = 4201;
    private static final String PREFS = "hlb-native";
    private static final String K_URI = "treeUri";
    private static final String K_NAME = "dirName";
    private static final String K_SNAP = "snapDocUri";
    private static final String K_PARENT = "snapParent";
    private static final String K_PREV = "prevDocUri";

    private final Activity act;
    private final WebView web;
    private final LocalServer server;
    private final ScreenTimeBridge usageBridge;
    private final SharedPreferences prefs;
    private volatile String pendingCb = null;

    public SnapshotBridge(Activity act, WebView web, LocalServer server) {
        this.act = act;
        this.web = web;
        this.server = server;
        this.usageBridge = new ScreenTimeBridge(act, this, server);
        this.prefs = act.getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }

    public void detach() {
        pendingCb = null;
    }

    /** JS 调用入口：call(method, paramsJson, callbackId)，结果由 __HLBBridge.resolve 回填 */
    @JavascriptInterface
    public void call(String method, String paramsJson, String cbId) {
        try {
            if ("getState".equals(method)) {
                resolveAsync(cbId, stateJson());
            } else if ("loadSnapshot".equals(method)) {
                resolveAsync(cbId, loadSnapshotJson());
            } else if ("loadPrev".equals(method)) {
                resolveAsync(cbId, loadPrevJson());
            } else if ("loadAcks".equals(method)) {
                resolveAsync(cbId, acksJson());
            } else if ("pickDirectory".equals(method)) {
                pickDirectory(cbId);
            } else if ("clearDirectory".equals(method)) {
                clearDirectory();
                resolveAsync(cbId, "{}");
            } else if ("bars".equals(method)) {
                applyBars(paramsJson);
                resolveAsync(cbId, "{}");
            } else if (usageBridge.handleCall(method, paramsJson, cbId)) {
                // 屏幕时长相关方法已交给 ScreenTimeBridge 异步回填
            } else {
                // widget 等预留能力：静默成功，不打断前端
                resolveAsync(cbId, "{}");
            }
        } catch (Throwable t) {
            resolve(cbId, false, t.getClass().getSimpleName() + ":" + t.getMessage());
        }
    }

    /* ------------------------------------------------------------ 目录授权 */

    private void pickDirectory(final String cbId) {
        pendingCb = cbId;
        act.runOnUiThread(() -> {
            try {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                act.startActivityForResult(i, REQ_PICK);
            } catch (Throwable t) {
                pendingCb = null;
                resolve(cbId, false, "no-picker");
            }
        });
    }

    /** MainActivity.onActivityResult 转发进来 */
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_PICK) return;
        final String cb = pendingCb;
        pendingCb = null;
        if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
            resolve(cb, false, "canceled");
            return;
        }
        final Uri uri = data.getData();
        try {
            act.getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Throwable ignored) {
            // 个别 ROM 不支持持久化授权：本次会话仍可用，下次启动会要求重选
        }
        final String name = VaultScanner.displayName(act, uri);
        prefs.edit().putString(K_URI, uri.toString()).putString(K_NAME, name).apply();

        // 选完立刻扫一次，把正文预热到本地服务里（前端随后的 loadSnapshot 会直接命中）
        new Thread(() -> {
            VaultScanner.Found f = VaultScanner.find(act, uri);
            if (f != null) {
                byte[] d = VaultScanner.read(act, f.uri);
                if (d != null) {
                    server.setSnapshot(d);
                    prefs.edit().putString(K_SNAP, f.uri.toString()).apply();
                }
            }
            resolve(cb, true, dirJson(name, uri.toString()));
        }, "hlb-pick").start();
    }

    private void clearDirectory() {
        Uri uri = savedTree();
        if (uri != null) {
            try {
                act.getContentResolver().releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Throwable ignored) {
            }
        }
        prefs.edit().remove(K_URI).remove(K_NAME).remove(K_SNAP).remove(K_PREV).remove(K_PARENT).apply();
        server.clearSnapshot();
    }

    private Uri savedTree() {
        String s = prefs.getString(K_URI, null);
        if (s == null || s.isEmpty()) return null;
        try {
            return Uri.parse(s);
        } catch (Throwable t) {
            return null;
        }
    }

    /* ------------------------------------------------------------- 读快照 */

    private String stateJson() {
        Uri uri = savedTree();
        boolean ok = uri != null && VaultScanner.canRead(act, uri);
        try {
            return new JSONObject()
                    .put("authorized", ok)
                    .put("dirName", prefs.getString(K_NAME, ""))
                    .put("uri", uri == null ? "" : uri.toString())
                    .toString();
        } catch (Throwable t) {
            return "{\"authorized\":false}";
        }
    }

    private String loadSnapshotJson() {
        Uri uri = savedTree();
        if (uri == null) return failJson("no-permission", null);
        if (!VaultScanner.canRead(act, uri)) return failJson("permission-lost", null);

        // 快路径：上次命中的 document uri 直接读（大库里避免每次全树扫描）。
        // 插件是「写 .tmp 再 rename」，rename 后 document id 一般保持不变；
        // 万一失效（文件被删/被移动）read() 返回 null，就走下面的全树扫描。
        Uri cached = savedSnap();
        if (cached != null) {
            byte[] d = VaultScanner.read(act, cached);
            if (d != null && d.length > 2) {
                server.setSnapshot(d);
                return metaJson(d, "snapshot.json", prefs.getString(K_NAME, ""));
            }
        }

        VaultScanner.Scan s = VaultScanner.scan(act, uri, VaultScanner.SNAP, null);
        if (s.found == null) return failJson("not-found", s);

        byte[] data = VaultScanner.read(act, s.found.uri);
        if (data == null) return failJson("read-failed", s);
        if (data.length == 0) return failJson("empty", s);

        prefs.edit().putString(K_SNAP, s.found.uri.toString()).putString(K_PARENT, s.found.parent).apply();
        server.setSnapshot(data);
        return metaJson(data, s.found.name, s.found.parent);
    }

    /** 失败也要回「为什么 + 看到了什么」：JS 侧要拼人话提示与诊断 */
    private String failJson(String reason, VaultScanner.Scan s) {
        try {
            JSONObject o = new JSONObject();
            o.put("found", false);
            o.put("reason", reason);
            o.put("dirName", prefs.getString(K_NAME, ""));
            o.put("hits", s == null ? 0 : s.hits);
            o.put("scanned", s == null ? 0 : s.scanned);
            JSONArray arr = new JSONArray();
            if (s != null) for (String d : s.dirs) arr.put(d);
            o.put("dirs", arr);
            return o.toString();
        } catch (Throwable t) {
            return "{\"found\":false,\"reason\":\"json-failed\"}";
        }
    }

    /**
     * 上一版快照（CodeBuddy 建议 2026-10-18）：
     * 主快照 JSON 解析失败时，前端再要这一份；两份都坏才进「离线包待重新导出」空态。
     * 只读：只 openInputStream，绝不写回镜像。
     */
    private String loadPrevJson() {
        Uri uri = savedTree();
        if (uri == null) return "{\"found\":false,\"reason\":\"no-permission\"}";
        if (!VaultScanner.canRead(act, uri)) return "{\"found\":false,\"reason\":\"permission-lost\"}";

        Uri cached = savedPrev();
        if (cached != null) {
            byte[] d = VaultScanner.read(act, cached);
            if (d != null && d.length > 2) {
                server.setPrev(d);
                return metaJson(d, VaultScanner.PREV, prefs.getString(K_PARENT, ""));
            }
        }

        VaultScanner.Found f = VaultScanner.findPrev(act, uri, prefs.getString(K_PARENT, null));
        if (f == null) return "{\"found\":false,\"reason\":\"not-found\"}";
        byte[] data = VaultScanner.read(act, f.uri);
        if (data == null || data.length == 0) return "{\"found\":false,\"reason\":\"read-failed\"}";

        prefs.edit().putString(K_PREV, f.uri.toString()).apply();
        server.setPrev(data);
        return metaJson(data, f.name, f.parent);
    }

    /** P3-8：把 usage-ack/ 里读到的回执按 [{name,text}] 回给 JS；没授权/没目录就回 [] */
    private String acksJson() {
        Uri uri = savedTree();
        if (uri == null || !VaultScanner.canRead(act, uri)) return "[]";
        try {
            JSONArray arr = new JSONArray();
            for (VaultScanner.Ack a : VaultScanner.listAcks(act, uri, 50)) {
                arr.put(new JSONObject().put("name", a.name == null ? "" : a.name).put("text", a.text == null ? "" : a.text));
            }
            return arr.toString();
        } catch (Throwable t) {
            return "[]";
        }
    }

    private String metaJson(byte[] data, String name, String parent) {        try {
            return new JSONObject()
                    .put("found", true)
                    .put("name", name == null ? "snapshot.json" : name)
                    .put("size", data.length)
                    .put("parent", parent == null ? "" : parent)
                    .put("token", String.valueOf(System.currentTimeMillis()))
                    .toString();
        } catch (Throwable t) {
            return "{\"found\":false,\"reason\":\"json-failed\"}";
        }
    }

    private Uri savedPrev() {
        String s = prefs.getString(K_PREV, null);
        if (s == null || s.isEmpty()) return null;
        try {
            return Uri.parse(s);
        } catch (Throwable t) {
            return null;
        }
    }

    private Uri savedSnap() {
        String s = prefs.getString(K_SNAP, null);
        if (s == null || s.isEmpty()) return null;
        try {
            return Uri.parse(s);
        } catch (Throwable t) {
            return null;
        }
    }

    /* --------------------------------------------------------- 状态栏染色 */

    private void applyBars(String paramsJson) {
        String color = null;
        boolean dark = false;
        try {
            JSONObject p = new JSONObject(paramsJson == null ? "{}" : paramsJson);
            color = p.optString("color", null);
            dark = p.optBoolean("dark", false);
        } catch (Throwable ignored) {
        }
        int c;
        try {
            c = Color.parseColor(color);
        } catch (Throwable t) {
            return;
        }
        final int fc = c;
        final boolean fd = dark;
        act.runOnUiThread(() -> {
            if (act instanceof MainActivity) ((MainActivity) act).applyBars(fc, fd);
        });
    }

    /* ------------------------------------------------------------- 回填 JS */

    void resolveAsync(final String cbId, final String payload) {
        new Thread(() -> resolve(cbId, true, payload), "hlb-resolve").start();
    }

    void resolve(String cbId, final boolean okFlag, final String payload) {
        if (cbId == null || web == null) return;
        final String js = "window.__HLBBridge&&window.__HLBBridge.resolve("
                + JSONObject.quote(cbId) + "," + okFlag + "," + JSONObject.quote(payload == null ? "" : payload) + ");";
        web.post(() -> {
            try {
                web.evaluateJavascript(js, null);
            } catch (Throwable ignored) {
            }
        });
    }

    private static String dirJson(String name, String uri) {
        try {
            return new JSONObject().put("dirName", name == null ? "" : name).put("uri", uri == null ? "" : uri).toString();
        } catch (Throwable t) {
            return "{\"dirName\":\"\"}";
        }
    }
}
