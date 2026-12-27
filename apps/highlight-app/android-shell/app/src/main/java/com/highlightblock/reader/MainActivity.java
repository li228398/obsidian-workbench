package com.highlightblock.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * 高亮块 · 安卓原生壳。
 *
 * 结构刻意做到极简（零第三方依赖）：
 *   assets/public/      ← Web App 整包（与 PWA 同一份源码同步而来）
 *   LocalServer          ← 127.0.0.1:8971 起本地 http 服务，保证 localStorage / SW 有稳定同源
 *   SnapshotBridge       ← 注入 __HLBNative，走 SAF 目录授权，扫描「高亮块镜像/snapshot.json」
 *
 * 为什么不用 file:// 直接加载：
 *   file:// 是不透明源，localStorage / service worker / fetch 都不可用或行为不一致；
 *   固定端口的本地 http 让 App 与浏览器行为完全一致（同源、可离线、SW 可注册）。
 */
public class MainActivity extends Activity {
    private WebView web;
    private LocalServer server;
    private SnapshotBridge bridge;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);

        final int bg = getColor(R.color.app_bg);
        Window win = getWindow();
        win.setStatusBarColor(bg);
        win.setNavigationBarColor(bg);
        win.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);

        web = new WebView(this);
        web.setBackgroundColor(bg);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " HighlightBlockApp/1.0");

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        server = new LocalServer(this);
        String url;
        try {
            server.start();
            url = "http://127.0.0.1:" + server.getPort() + "/";
        } catch (Throwable t) {
            // 本地服务起不来时退化为 file://（功能降级但仍可看已缓存的快照）
            url = "file:///android_asset/public/highlight-app.html";
        }

        bridge = new SnapshotBridge(this, web, server);
        web.addJavascriptInterface(bridge, "__HLBNative");

        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);
        web.loadUrl(url);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (bridge != null) bridge.onActivityResult(requestCode, resultCode, data);
    }

    /**
     * 实体返回键：先问 Web 端「你还能退一层吗」（__HLB_back），它管着
     * 抽屉 / 命令面板 / 详情页 / 非首页 tab；它说不能了，才轮到 WebView 历史；
     * 连历史都没有才真的退出 App。
     *
     * 为什么不能只靠 web.canGoBack()：hash 路由下每次 tab 切换都进历史，
     * 于是「返回」会退到上一个 tab 而不是退出详情，用户按两下就乱了。
     */
    @Override
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript(
            "(function(){try{return (window.__HLB_back&&window.__HLB_back())?'1':'0'}catch(e){return '0'}})()",
            value -> {
                if ("\"1\"".equals(value)) return;      // Web 端已处理
                if (web.canGoBack()) { web.goBack(); return; }
                runOnUiThread(this::finish);            // 真的到底了
            });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) bridge.detach();
        if (web != null) {
            web.destroy();
            web = null;
        }
        if (server != null) server.stop();
        super.onDestroy();
    }

    /** 供 SnapshotBridge 染色状态栏/导航栏（跟随 Web 端主题深浅） */
    void applyBars(int color, boolean dark) {
        Window win = getWindow();
        win.setStatusBarColor(color);
        win.setNavigationBarColor(color);
        int flags = win.getDecorView().getSystemUiVisibility();
        if (dark) {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        } else {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        win.getDecorView().setSystemUiVisibility(flags);
    }
}
