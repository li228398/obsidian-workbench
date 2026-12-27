package com.highlightblock.reader;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;

/**
 * 在用户授权的 SAF 目录里找「高亮块镜像/snapshot.json」。
 *
 * 规则（与 App 的 Web 侧一致，也和 06 文档 §9 的镜像位置约定一致）：
 *   - 只在用户选中的那棵树里找，最多向下 3 层；
 *   - 跳过所有 `.` 开头的目录（.obsidian / .trash 等，那里不该有镜像）；
 *   - 多个 snapshot.json 时优先「父目录名含 高亮块镜像」，其次层级浅，再其次修改时间新。
 *
 * 只用 framework 的 DocumentsContract，不引 androidx.documentfile，保持零依赖。
 */
public class VaultScanner {
    // v38：3 → 4。测试库的镜像在库根下（depth 1），但有些人把库套了一层
    // 「同步盘/手机备份/Obsidian/库名/高亮块镜像」，3 层够不到。
    private static final int MAX_DEPTH = 4;
    public static final String SNAP = "snapshot.json";
    public static final String PREV = "snapshot.prev.json";
    private static final String MIRROR = "高亮块镜像";

    private static final String[] PROJ = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_SIZE,
    };

    public static class Found {
        public Uri uri;
        public String name;
        public long mtime;
        public long size;
        public int depth;
        public String parent = "";

        int rank() {
            if (parent != null && parent.contains(MIRROR)) return 0;
            return 1 + depth;
        }
    }

    private static class Node {
        final String docId;
        final String name;
        final int depth;

        Node(String docId, String name, int depth) {
            this.docId = docId;
            this.name = name;
            this.depth = depth;
        }
    }

    /** 授权目录的显示名（用于设置页/提示） */
    public static String displayName(Context ctx, Uri treeUri) {
        try (Cursor c = ctx.getContentResolver().query(
                DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri)),
                new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null) return n;
            }
        } catch (Throwable ignored) {
        }
        String seg = treeUri.getLastPathSegment();
        return seg == null ? "" : seg;
    }

    /** 授权是否还活着（用户可能在系统设置里撤销；换手机/换库也会失效） */
    public static boolean canRead(Context ctx, Uri treeUri) {
        try (Cursor c = ctx.getContentResolver().query(
                DocumentsContract.buildChildDocumentsUriUsingTree(treeUri,
                        DocumentsContract.getTreeDocumentId(treeUri)),
                new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID}, null, null, null)) {
            return c != null;
        } catch (Throwable t) {
            return false;
        }
    }

    public static Found find(Context ctx, Uri treeUri) {
        return scan(ctx, treeUri, SNAP, null).found;
    }

    /** 上一版快照（主快照损坏时回退用）；preferParent = 主快照所在目录名，优先同目录 */
    public static Found findPrev(Context ctx, Uri treeUri, String preferParent) {
        return scan(ctx, treeUri, PREV, preferParent).found;
    }

    /**
     * 扫描结果（v38）：除了「找到哪个」，还要能回答「为什么没找到」。
     *
     * 用户报「手机里明明有镜像，App 说没有」时，光回 found=false 没法定位——
     * 可能是选错了目录、文件改了名、SAF 读不到某个子目录。
     * 所以把扫描过的目录数、命中数、以及前若干个目录名一起带回 JS，
     * 由前端拼成人话（还会给一个「复制诊断」按钮）。
     */
    public static class Scan {
        public Found found;
        public int hits;
        public int scanned;
        public List<String> dirs = new ArrayList<>();
    }

    /** 目录/文件名归一：去零宽字符、去首尾空白、忽略大小写（中文名在个别 ROM 上会带全角空格） */
    private static String norm(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\u200B' || c == '\u200C' || c == '\u200D' || c == '\uFEFF' || c == '\u00A0') continue;
            b.append(c);
        }
        return b.toString().trim().toLowerCase();
    }

    private static boolean nameEq(String a, String want) {
        return norm(a).equals(norm(want));
    }

    public static Scan scan(Context ctx, Uri treeUri, String wantName, String preferParent) {
        Scan out = new Scan();
        LinkedList<Node> queue = new LinkedList<>();
        queue.add(new Node(DocumentsContract.getTreeDocumentId(treeUri), displayName(ctx, treeUri), 0));
        List<Found> hits = new ArrayList<>();

        while (!queue.isEmpty()) {
            Node n = queue.poll();
            out.scanned++;
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, n.docId);
            try (Cursor c = ctx.getContentResolver().query(children, PROJ, null, null, null)) {
                if (c == null) continue;
                while (c.moveToNext()) {
                    String id = c.getString(0);
                    String name = c.isNull(1) ? "" : c.getString(1);
                    String mime = c.isNull(2) ? "" : c.getString(2);
                    long mtime = c.isNull(3) ? 0L : c.getLong(3);
                    long size = c.isNull(4) ? 0L : c.getLong(4);

                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        if (n.depth < MAX_DEPTH && !name.startsWith(".")) {
                            // 只留「像库根」的前几层名字，够用户看出自己选错了哪一层
                            if (out.dirs.size() < 40) out.dirs.add((n.depth == 0 ? "" : "…/") + name);
                            queue.add(new Node(id, name, n.depth + 1));
                        }
                    } else if (nameEq(name, wantName)) {
                        Found f = new Found();
                        f.uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id);
                        f.name = name;
                        f.mtime = mtime;
                        f.size = size;
                        f.depth = n.depth;
                        f.parent = n.name;
                        hits.add(f);
                    }
                }
            } catch (Throwable ignored) {
                // 单个目录读不了（权限/坏节点）就跳过，继续找别的
            }
        }

        out.hits = hits.size();
        Found best = null;
        for (Found f : hits) {
            if (best == null) {
                best = f;
                continue;
            }
            boolean fSame = preferParent != null && preferParent.equals(f.parent);
            boolean bSame = preferParent != null && preferParent.equals(best.parent);
            if (fSame != bSame) {
                if (fSame) best = f;
                continue;
            }
            int r1 = f.rank();
            int r2 = best.rank();
            if (r1 < r2 || (r1 == r2 && f.mtime > best.mtime)) best = f;
        }
        out.found = best;
        return out;
    }

    /**
     * P3-8：在已授权的树里找 `usage-ack/` 目录，读出里面的 json 回执。
     * 只读、只认文件名以 .json 结尾、单文件 ≤ 256KB、最多 50 份、总量 ≤ 2MB，
     * 避免异常目录把桥接字符串撑爆。找不到就回空列表，前端再退回「手动选文件」。
     */
    public static class Ack {
        public String name;
        public String text;
    }

    public static List<Ack> listAcks(Context ctx, Uri treeUri, int maxFiles) {
        List<Ack> out = new ArrayList<>();
        LinkedList<Node> queue = new LinkedList<>();
        queue.add(new Node(DocumentsContract.getTreeDocumentId(treeUri), displayName(ctx, treeUri), 0));
        int total = 0;
        while (!queue.isEmpty() && out.size() < maxFiles) {
            total = 0;
            for (Ack a : out) total += a.text.length();
            if (total >= (2 << 20)) break;
            Node n = queue.poll();
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, n.docId);
            try (Cursor c = ctx.getContentResolver().query(children, PROJ, null, null, null)) {
                if (c == null) continue;
                while (c.moveToNext() && out.size() < maxFiles && total < (2 << 20)) {
                    String id = c.getString(0);
                    String name = c.isNull(1) ? "" : c.getString(1);
                    String mime = c.isNull(2) ? "" : c.getString(2);
                    long size = c.isNull(4) ? 0L : c.getLong(4);
                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        if (n.depth < MAX_DEPTH && !name.startsWith(".")) {
                            if (norm(name).equals("usage-ack")) {
                                readAckDir(ctx, treeUri, id, out, maxFiles, total);
                            } else {
                                queue.add(new Node(id, name, n.depth + 1));
                            }
                        }
                    }
                }
            } catch (Throwable ignored) {
                // 单个目录读不了就跳过
            }
        }
        return out;
    }

    private static void readAckDir(Context ctx, Uri treeUri, String dirId, List<Ack> out, int maxFiles, int already) {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, dirId);
        int total = already;
        try (Cursor c = ctx.getContentResolver().query(children, PROJ, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext() && out.size() < maxFiles && total < (2 << 20)) {
                String id = c.getString(0);
                String name = c.isNull(1) ? "" : c.getString(1);
                String mime = c.isNull(2) ? "" : c.getString(2);
                long size = c.isNull(4) ? 0L : c.getLong(4);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) continue;
                if (!norm(name).endsWith(".json")) continue;
                if (size > 256 * 1024) continue;
                byte[] d = read(ctx, DocumentsContract.buildDocumentUriUsingTree(treeUri, id));
                if (d == null || d.length == 0 || d.length > 256 * 1024) continue;
                Ack a = new Ack();
                a.name = name;
                a.text = new String(d, StandardCharsets.UTF_8);
                out.add(a);
                total += a.text.length();
            }
        } catch (Throwable ignored) {
        }
    }

    public static byte[] read(Context ctx, Uri docUri) {
        try (InputStream is = ctx.getContentResolver().openInputStream(docUri)) {
            if (is == null) return null;
            ByteArrayOutputStream bos = new ByteArrayOutputStream(1 << 21);
            byte[] buf = new byte[65536];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        } catch (Throwable t) {
            return null;
        }
    }
}
