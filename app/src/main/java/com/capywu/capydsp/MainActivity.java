package com.capywu.capydsp;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * Capy DSP：把 Capy EQ 的車用 DSP 介面（網頁）放進 WebView，
 * 再提供原生的藍牙（BLE）、麥克風權限和存檔給網頁使用。
 * DSP 藍牙：全音素是服務 AE30，寫入 AE01（不需回應），通知 AE02，指令格式跟 USB 完全一樣。
 * JBL DSP3544 由網頁端用 setProfiles 換成 FFE0 / AE00 / FFF0，每段 20 bytes。
 */
@SuppressLint("MissingPermission")
public class MainActivity extends Activity {
    private static final UUID SVC = UUID.fromString("0000ae30-0000-1000-8000-00805f9b34fb");
    private static final UUID TX = UUID.fromString("0000ae01-0000-1000-8000-00805f9b34fb");
    private static final UUID RX = UUID.fromString("0000ae02-0000-1000-8000-00805f9b34fb");
    // 可以換成別的品牌（例如 JBL：FFE0/FFE1、AE00/AE01/AE02、FFF0/FFF2/FFF1），依序嘗試
    private volatile java.util.List<UUID[]> profiles = java.util.Collections.singletonList(new UUID[]{SVC, TX, RX});
    private volatile int chunkMax = 244;
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int REQ_PERM = 1, REQ_AUDIO = 2, REQ_FILE = 3;

    private WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private PermissionRequest pendingAudio;
    private ValueCallback<Uri[]> fileCb;

    // ---------- 藍牙狀態 ----------
    private BluetoothAdapter adapter;
    private BluetoothLeScanner scanner;
    private ScanCallback scanCb;
    private final Map<String, JSONObject> found = new LinkedHashMap<>();
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic txChar, rxChar;
    private volatile boolean ready = false, discovering = false;
    private volatile int mtu = 23;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private final Semaphore writeDone = new Semaphore(0);
    private final Map<String, Uri> saved = new HashMap<>();
    private BluetoothManager btm;
    private int scanGen = 0;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        btm = (BluetoothManager) getSystemService(BLUETOOTH_SERVICE);
        adapter = btm != null ? btm.getAdapter() : null;

        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0D0F12);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        web.addJavascriptInterface(new BleBridge(), "AndroidBle");
        web.addJavascriptInterface(new FilesBridge(), "AndroidFiles");

        // 用 https 網址載入內建網頁（麥克風等功能需要安全的網址）
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                ui.post(() -> {
                    boolean audio = false;
                    for (String r : request.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) audio = true;
                    if (!audio) { request.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        pendingAudio = request;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                startActivityForResult(Intent.createChooser(i, "選擇設定檔"), REQ_FILE);
                return true;
            }
        });
        setContentView(web);
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html?mobile=1");
        boolean all = true;
        for (String x : perms()) if (checkSelfPermission(x) != PackageManager.PERMISSION_GRANTED) all = false;
        if (!all) requestPermissions(perms(), REQ_PERM);
    }

    // ---------- 權限 ----------
    private String[] perms() {
        List<String> p = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) {
            p.add(Manifest.permission.BLUETOOTH_SCAN);
            p.add(Manifest.permission.BLUETOOTH_CONNECT);
        }
        // 很多手機（小米、OPPO、華為…）沒有定位權限就搜尋不到藍牙裝置，所以每個版本都要
        p.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT < 29) p.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        p.add(Manifest.permission.RECORD_AUDIO);
        return p.toArray(new String[0]);
    }

    private boolean hasBlePerms() {
        if (Build.VERSION.SDK_INT >= 31) {
            return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] p, int[] res) {
        super.onRequestPermissionsResult(code, p, res);
        if (code == REQ_AUDIO && pendingAudio != null) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pendingAudio.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else pendingAudio.deny();
            pendingAudio = null;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == REQ_FILE && fileCb != null) {
            Uri u = (result == RESULT_OK && data != null) ? data.getData() : null;
            fileCb.onReceiveValue(u != null ? new Uri[]{u} : null);
            fileCb = null;
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.__back && window.__back()) ? 1 : 0", v -> {
            if (!"1".equals(v)) MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onDestroy() {
        closeGatt();
        writer.shutdownNow();
        super.onDestroy();
    }

    // ---------- 呼叫網頁 ----------
    private void js(final String code) {
        ui.post(() -> web.evaluateJavascript(code, null));
    }

    private void state(String st, String msg) {
        js("window.__ble && window.__ble.onState && window.__ble.onState(" + JSONObject.quote(st) + "," + JSONObject.quote(msg == null ? "" : msg) + ")");
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 3);
        for (int i = 0; i < b.length; i++) {
            if (i > 0) sb.append(' ');
            sb.append(String.format("%02x", b[i] & 0xff));
        }
        return sb.toString();
    }

    private static byte[] unhex(String s) {
        String[] parts = s.trim().split("\\s+");
        byte[] out = new byte[parts.length];
        for (int i = 0; i < parts.length; i++) out[i] = (byte) Integer.parseInt(parts[i], 16);
        return out;
    }

    private void closeGatt() {
        ready = false;
        discovering = false;
        if (gatt != null) {
            try { gatt.disconnect(); } catch (Exception ignored) { }
            try { gatt.close(); } catch (Exception ignored) { }
            gatt = null;
        }
        txChar = null;
        rxChar = null;
    }

    // ---------- 藍牙連線 ----------
    private final BluetoothGattCallback gattCb = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                discovering = false;
                if (!g.requestMtu(247)) discover(g);
                // 有些手機不會回報 MTU 結果：1.5 秒後直接找服務
                ui.postDelayed(() -> { if (gatt == g && !discovering && !ready) discover(g); }, 1500);
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                boolean was = ready;
                closeGatt();
                state(was ? "disconnected" : "error", was ? "" : "連不上 DSP（代碼 " + status + "）");
            }
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int m, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = m;
            discover(g);
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            BluetoothGattService s = null; UUID[] used = null;
            for (UUID[] p : profiles) { s = g.getService(p[0]); if (s != null) { used = p; break; } }
            if (s == null) { state("error", "這個藍牙裝置不是 DSP（找不到通訊服務）"); g.disconnect(); return; }
            txChar = s.getCharacteristic(used[1]);
            rxChar = s.getCharacteristic(used[2]);
            if (txChar == null || rxChar == null) { state("error", "DSP 的藍牙通道不完整"); g.disconnect(); return; }
            g.setCharacteristicNotification(rxChar, true);
            BluetoothGattDescriptor d = rxChar.getDescriptor(CCCD);
            if (d == null) { ready = true; state("ready", ""); return; }
            boolean ok;
            if (Build.VERSION.SDK_INT >= 33) {
                ok = g.writeDescriptor(d, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == BluetoothGatt.GATT_SUCCESS;
            } else {
                d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                ok = g.writeDescriptor(d);
            }
            if (!ok) { ready = true; state("ready", ""); }
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            ready = true;
            state("ready", "");
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            writeDone.release();
        }

        // Android 13 以上
        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            if (RX.equals(c.getUuid())) js("window.__ble && window.__ble.onData && window.__ble.onData('" + hex(value) + "')");
        }

        // Android 12 以下
        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            if (Build.VERSION.SDK_INT >= 33) return;
            byte[] v = c.getValue();
            if (v != null && RX.equals(c.getUuid())) js("window.__ble && window.__ble.onData && window.__ble.onData('" + hex(v) + "')");
        }
    };

    private boolean locationOn() {
        try {
            LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
            if (lm == null) return true;
            if (Build.VERSION.SDK_INT >= 28) return lm.isLocationEnabled();
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception e) { return true; }
    }

    private void stopScanNow() {
        if (scanner != null && scanCb != null) { try { scanner.stopScan(scanCb); } catch (Exception ignored) { } }
        scanCb = null;
    }

    private void addDevice(BluetoothDevice d, String name, int rssi, boolean connected) {
        try {
            JSONObject o = new JSONObject();
            String n = name;
            if (n == null) { try { n = d.getName(); } catch (SecurityException ignored) { } }
            o.put("address", d.getAddress());
            o.put("name", n == null ? "" : n);
            o.put("rssi", rssi);
            o.put("connected", connected);
            found.put(d.getAddress(), o);
        } catch (Exception ignored) { }
    }

    private void discover(BluetoothGatt g) {
        if (discovering) return;
        discovering = true;
        g.discoverServices();
    }

    @SuppressWarnings("deprecation")
    private void writeChunk(byte[] chunk) throws InterruptedException {
        BluetoothGatt g = gatt;
        BluetoothGattCharacteristic c = txChar;
        if (g == null || c == null) return;
        writeDone.drainPermits();
        // 支援「不需回應」就用它（快）；不支援的模組改用一般寫入
        int wt = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0 ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;
        for (int tries = 0; tries < 20; tries++) {
            boolean ok;
            if (Build.VERSION.SDK_INT >= 33) {
                ok = g.writeCharacteristic(c, chunk, wt) == BluetoothGatt.GATT_SUCCESS;
            } else {
                c.setWriteType(wt);
                c.setValue(chunk);
                ok = g.writeCharacteristic(c);
            }
            if (ok) { writeDone.tryAcquire(300, TimeUnit.MILLISECONDS); return; }
            Thread.sleep(15); // 藍牙忙碌中，稍等再送
        }
    }

    public class BleBridge {
        @JavascriptInterface
        public boolean ready() { return hasBlePerms(); }

        @JavascriptInterface
        public void requestPermissions() { ui.post(() -> MainActivity.this.requestPermissions(perms(), REQ_PERM)); }

        @JavascriptInterface
        public boolean enabled() { return adapter != null && adapter.isEnabled(); }

        // 搜尋前的問題（藍牙沒開、沒權限、定位沒開），沒問題回傳空字串
        @JavascriptInterface
        public String scanIssue() {
            if (adapter == null) return "這支手機沒有低功耗藍牙";
            if (!adapter.isEnabled()) return "bt";
            if (!hasBlePerms()) return "perm";
            if (!locationOn()) return "location";
            return "";
        }

        @JavascriptInterface
        public void openLocationSettings() {
            ui.post(() -> { try { startActivity(new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS)); } catch (Exception ignored) { } });
        }

        @JavascriptInterface
        public void startScan() {
            ui.post(() -> {
                if (adapter == null || !adapter.isEnabled()) {
                    Toast.makeText(MainActivity.this, "請先打開手機的藍牙", Toast.LENGTH_LONG).show();
                    try { startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)); } catch (Exception ignored) { }
                    return;
                }
                stopScanNow(); // 直接停掉上一次的搜尋（不能用 post，不然會把這次的搜尋也停掉）
                found.clear();
                // 1. 已經跟手機連著的低功耗藍牙裝置（DSP 被連著時不會廣播，搜尋找不到）
                try {
                    if (btm != null) for (BluetoothDevice d : btm.getConnectedDevices(BluetoothProfile.GATT)) addDevice(d, null, 0, true);
                } catch (Exception ignored) { }
                // 2. 配對過、支援低功耗藍牙的裝置
                try {
                    Set<BluetoothDevice> bonded = adapter.getBondedDevices();
                    if (bonded != null) for (BluetoothDevice d : bonded) {
                        int t = d.getType();
                        if ((t == BluetoothDevice.DEVICE_TYPE_LE || t == BluetoothDevice.DEVICE_TYPE_DUAL) && !found.containsKey(d.getAddress())) addDevice(d, null, 0, false);
                    }
                } catch (Exception ignored) { }
                if (!found.isEmpty()) pushScan();
                // 3. 搜尋附近正在廣播的裝置
                scanner = adapter.getBluetoothLeScanner();
                if (scanner == null) return;
                final int gen = ++scanGen;
                scanCb = new ScanCallback() {
                    @Override
                    public void onScanResult(int type, ScanResult r) {
                        BluetoothDevice d = r.getDevice();
                        String name = r.getScanRecord() != null ? r.getScanRecord().getDeviceName() : null;
                        boolean isNew = !found.containsKey(d.getAddress());
                        addDevice(d, name, r.getRssi(), false);
                        if (isNew) pushScan();
                    }

                    @Override
                    public void onScanFailed(int code) {
                        js("window.__ble && window.__ble.onScanError && window.__ble.onScanError(" + code + ")");
                    }
                };
                ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
                try { scanner.startScan(null, st, scanCb); }
                catch (Exception e) { js("window.__ble && window.__ble.onScanError && window.__ble.onScanError(-1)"); }
                ui.postDelayed(() -> { if (gen == scanGen) stopScanNow(); }, 25000);
            });
        }

        private void pushScan() {
            JSONArray a = new JSONArray();
            for (JSONObject o : found.values()) a.put(o);
            js("window.__ble && window.__ble.onScan && window.__ble.onScan(" + JSONObject.quote(a.toString()) + ")");
        }

        @JavascriptInterface
        public void stopScan() { ui.post(MainActivity.this::stopScanNow); }

        @JavascriptInterface
        public void connect(final String address) {
            ui.post(() -> {
                stopScanNow();
                closeGatt();
                if (adapter == null || !adapter.isEnabled()) { state("error", "手機的藍牙沒有打開"); return; }
                try {
                    BluetoothDevice d = adapter.getRemoteDevice(address);
                    mtu = 23;
                    gatt = d.connectGatt(MainActivity.this, false, gattCb, BluetoothDevice.TRANSPORT_LE);
                } catch (Exception e) {
                    state("error", "藍牙連線失敗：" + e.getMessage());
                }
            });
        }

        // 寫入：依 MTU 分段（每段最多 MTU−3 bytes），一段一段送
        @JavascriptInterface
        public boolean write(String hexStr) {
            if (!ready || gatt == null) return false;
            final byte[] data;
            try { data = unhex(hexStr); } catch (Exception e) { return false; }
            writer.execute(() -> {
                int size = Math.max(20, Math.min(chunkMax, mtu - 3));
                try {
                    for (int o = 0; o < data.length; o += size) {
                        int n = Math.min(size, data.length - o);
                        byte[] chunk = new byte[n];
                        System.arraycopy(data, o, chunk, 0, n);
                        writeChunk(chunk);
                    }
                } catch (InterruptedException ignored) { }
            });
            return true;
        }

        @JavascriptInterface
        public void disconnect() { ui.post(MainActivity.this::closeGatt); }

        // 設定要找的藍牙服務：[[服務, 寫入, 通知], ...]，以及每段最多幾 bytes
        @JavascriptInterface
        public void setProfiles(String json, int chunk) {
            try {
                org.json.JSONArray a = new org.json.JSONArray(json);
                java.util.List<UUID[]> l = new java.util.ArrayList<>();
                for (int i = 0; i < a.length(); i++) { org.json.JSONArray p = a.getJSONArray(i); l.add(new UUID[]{UUID.fromString(p.getString(0)), UUID.fromString(p.getString(1)), UUID.fromString(p.getString(2))}); }
                if (!l.isEmpty()) profiles = l;
                chunkMax = Math.max(20, Math.min(244, chunk));
            } catch (Exception ignored) { }
        }
    }

    // ---------- 存檔：手機的「下載／CapyDSP」資料夾 ----------
    public class FilesBridge {
        @JavascriptInterface
        public String saveText(String name, String text) { return save(name, text.getBytes(StandardCharsets.UTF_8)); }

        @JavascriptInterface
        public String saveBase64(String name, String b64) { return save(name, Base64.decode(b64, Base64.DEFAULT)); }

        private String save(String name, byte[] bytes) {
            try {
                String mime = name.endsWith(".json") ? "application/json" : "application/octet-stream";
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CapyDSP");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new Exception("無法建立檔案");
                    try (OutputStream o = getContentResolver().openOutputStream(uri)) {
                        if (o == null) throw new Exception("無法寫入檔案");
                        o.write(bytes);
                    }
                    String p = "下載/CapyDSP/" + name;
                    saved.put(p, uri);
                    return p;
                }
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "CapyDSP");
                if (!dir.exists() && !dir.mkdirs()) dir = getExternalFilesDir(null);
                File f = new File(dir, name);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(bytes); }
                return f.getAbsolutePath();
            } catch (Exception e) {
                return "儲存失敗：" + e.getMessage();
            }
        }

        @JavascriptInterface
        public void share(String path) {
            final Uri u = saved.get(path);
            if (u == null) return;
            ui.post(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_STREAM, u);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(i, "分享檔案"));
            });
        }
    }
}
