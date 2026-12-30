package com.highlightblock.reader;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 极简本地静态服务（只监听 127.0.0.1）。
 *
 * 两个用途：
 *   1) 把 assets/public 以 http 同源方式喂给 WebView —— localStorage / SW / fetch 正常；
 *   2) 提供 /__hlb/snapshot.json 直接把 2MB+ 的快照正文给前端 fetch，
 *      避免把大字符串塞进 evaluateJavascript（慢且可能在部分 WebView 上截断）。
 *
 * 端口固定 8971：localStorage 是按 origin 隔离的，端口一变"已读/喜欢/养成"就全丢。
 * 万一根端口被占才退到随机端口（此时会丢本机状态，属极端情况）。
 */
public class LocalServer {
    public static final int DEFAULT_PORT = 8971;
    public static final String SNAPSHOT_PATH = "/__hlb/snapshot.json";
    public static final String PREV_PATH = "/__hlb/snapshot.prev.json";
    public static final String USAGE_PATH = "/__hlb/usage.json";
    public static final String DAILY_USAGE_PATH = "/__hlb/daily-usage.json";
    public static final String NET_PATH = "/__hlb/net.json";

    private final Context ctx;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private ServerSocket socket;
    private volatile boolean running;
    private volatile byte[] snapshot;
    private volatile byte[] prev;
    private volatile byte[] usage;
    private volatile byte[] dailyUsage;
    private volatile byte[] netStats;

    public LocalServer(Context ctx) {
        this.ctx = ctx.getApplicationContext();
    }

    public void start() throws IOException {
        ServerSocket s;
        try {
            s = new ServerSocket(DEFAULT_PORT, 16, InetAddress.getByName("127.0.0.1"));
        } catch (IOException busy) {
            s = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        }
        socket = s;
        final ServerSocket ss = s;
        running = true;
        Thread t = new Thread(() -> {
            while (running) {
                try {
                    final Socket c = ss.accept();
                    pool.execute(() -> handle(c));
                } catch (IOException e) {
                    if (!running) break;
                }
            }
        }, "hlb-http");
        t.setDaemon(true);
        t.start();
    }

    public int getPort() {
        return socket != null ? socket.getLocalPort() : -1;
    }

    public void stop() {
        running = false;
        try {
            if (socket != null) socket.close();
        } catch (IOException ignored) {
        }
        pool.shutdownNow();
    }

    /** 原生侧扫到新快照就丢进来，前端 fetch 立刻能拿到最新一份 */
    public void setSnapshot(byte[] data) {
        this.snapshot = data;
    }

    /** 上一版快照（主快照解析失败时回退用），可为 null */
    public void setPrev(byte[] data) {
        this.prev = data;
    }

    public void clearSnapshot() {
        this.snapshot = null;
        this.prev = null;
    }

    /** 最近一次屏幕时长事件查询正文（内存缓存，供 /__hlb/usage.json 读取） */
    public void setUsage(byte[] data) {
        this.usage = data;
    }

    public void setDailyUsage(byte[] data) {
        this.dailyUsage = data;
    }

    public void setNetStats(byte[] data) {
        this.netStats = data;
    }

    private void handle(Socket c) {
        try (Socket s = c) {
            s.setSoTimeout(10000);
            BufferedReader in = new BufferedReader(
                    new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
            String requestLine = in.readLine();
            if (requestLine == null) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String target = parts[1];
            String h;
            while ((h = in.readLine()) != null && !h.isEmpty()) {
                // 头部读完即可，本服务不需要任何请求头
            }

            String path = target;
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);
            int hash = path.indexOf('#');
            if (hash >= 0) path = path.substring(0, hash);
            try {
                path = URLDecoder.decode(path, "UTF-8");
            } catch (Exception ignored) {
            }

            OutputStream os = new BufferedOutputStream(s.getOutputStream());

            if (SNAPSHOT_PATH.equals(path) || PREV_PATH.equals(path)) {
                byte[] data = SNAPSHOT_PATH.equals(path) ? snapshot : prev;
                if (data == null) {
                    write(os, method, "404 Not Found", "text/plain; charset=utf-8",
                            "snapshot not ready".getBytes(StandardCharsets.UTF_8));
                } else {
                    write(os, method, "200 OK", "application/json; charset=utf-8", data);
                }
                os.flush();
                return;
            }

            if (USAGE_PATH.equals(path)) {
                byte[] data = usage;
                if (data == null) {
                    write(os, method, "404 Not Found", "text/plain; charset=utf-8",
                            "usage not ready".getBytes(StandardCharsets.UTF_8));
                } else {
                    write(os, method, "200 OK", "application/json; charset=utf-8", data);
                }
                os.flush();
                return;
            }

            if (DAILY_USAGE_PATH.equals(path)) {
                byte[] data = dailyUsage;
                if (data == null) {
                    write(os, method, "404 Not Found", "text/plain; charset=utf-8",
                            "daily usage not ready".getBytes(StandardCharsets.UTF_8));
                } else {
                    write(os, method, "200 OK", "application/json; charset=utf-8", data);
                }
                os.flush();
                return;
            }

            if (NET_PATH.equals(path)) {
                byte[] data = netStats;
                if (data == null) {
                    write(os, method, "404 Not Found", "text/plain; charset=utf-8",
                            "net stats not ready".getBytes(StandardCharsets.UTF_8));
                } else {
                    write(os, method, "200 OK", "application/json; charset=utf-8", data);
                }
                os.flush();
                return;
            }

            String rel = path.startsWith("/") ? path.substring(1) : path;
            if (rel.isEmpty()) rel = "highlight-app.html";
            if (rel.contains("..")) {
                write(os, method, "404 Not Found", "text/plain; charset=utf-8",
                        "bad path".getBytes(StandardCharsets.UTF_8));
                os.flush();
                return;
            }

            byte[] body;
            AssetManager am = ctx.getAssets();
            try (InputStream is = am.open("public/" + rel)) {
                body = readAll(is);
            } catch (IOException notFound) {
                write(os, method, "404 Not Found", "text/plain; charset=utf-8",
                        ("not found: " + rel).getBytes(StandardCharsets.UTF_8));
                os.flush();
                return;
            }
            write(os, method, "200 OK", mime(rel), body);
            os.flush();
        } catch (Throwable ignored) {
            // 单请求失败不影响服务
        }
    }

    private static byte[] readAll(InputStream is) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(8192);
        byte[] buf = new byte[65536];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        return bos.toByteArray();
    }

    private static void write(OutputStream os, String method, String status, String contentType, byte[] body)
            throws IOException {
        String head = "HTTP/1.1 " + status + "\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        os.write(head.getBytes(StandardCharsets.ISO_8859_1));
        if (!"HEAD".equals(method)) os.write(body);
    }

    private static String mime(String rel) {
        String p = rel.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".txt") || p.endsWith(".md")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }
}
