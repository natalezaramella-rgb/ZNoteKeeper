package it.zaramella.znotekeeper;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.BitmapDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;

import java.util.EnumMap;
import java.util.Map;

/** QR code da inquadrare con il telefono; intanto chiede al sito, ogni 3 secondi, se il collegamento è pronto. */
public class PairActivity extends Activity {
    private static final long TTL = 10 * 60000L;
    // Resta lo stesso se la schermata si chiude mentre si usa il telefono.
    private static Pairing pairing;
    private static long born;

    private TextView top, bottom;
    private ImageView qr;
    private boolean visible, asking;
    private final Runnable tick = this::ask;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        int w = getResources().getDisplayMetrics().widthPixels;
        FrameLayout f = new FrameLayout(this);
        f.setBackgroundColor(Color.WHITE);
        qr = new ImageView(this);
        f.addView(qr);
        top = label(w, Gravity.TOP);
        bottom = label(w, Gravity.BOTTOM);
        f.addView(top);
        f.addView(bottom);
        qr.setOnClickListener(v -> {
            if (expired()) fresh();
        });
        setContentView(f);
        if (pairing == null || expired()) fresh();
        else draw();
    }

    private TextView label(int w, int edge) {
        TextView t = new TextView(this);
        t.setTextColor(Color.BLACK);
        t.setTextSize(edge == Gravity.TOP ? 11 : 15);
        t.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(Math.round(w * .6f), Math.round(w * .15f), edge | Gravity.CENTER_HORIZONTAL);
        if (edge == Gravity.TOP) p.topMargin = Math.round(w * .035f);
        else p.bottomMargin = Math.round(w * .035f);
        t.setLayoutParams(p);
        return t;
    }

    private static boolean expired() {
        return System.currentTimeMillis() - born > TTL;
    }

    private void fresh() {
        pairing = new Pairing();
        born = System.currentTimeMillis();
        draw();
        if (visible) ask();
    }

    private void draw() {
        qr.setImageDrawable(code(pairing.link()));
        qr.setAlpha(1f);
        top.setText("Inquadra con\nil telefono");
        bottom.setText(pairing.check());
    }

    private BitmapDrawable code(String s) {
        try {
            Map<EncodeHintType, Object> h = new EnumMap<>(EncodeHintType.class);
            h.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.L);
            h.put(EncodeHintType.MARGIN, 0);
            BitMatrix m = new QRCodeWriter().encode(s, BarcodeFormat.QR_CODE, 0, 0, h);
            int n = m.getWidth();
            Bitmap bm = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888);
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) bm.setPixel(x, y, m.get(x, y) ? Color.BLACK : Color.WHITE);
            // Quadretti di pixel interi: più facili da leggere per la fotocamera.
            int side = Math.round(getResources().getDisplayMetrics().widthPixels * .64f) / n * n;
            qr.setLayoutParams(new FrameLayout.LayoutParams(side, side, Gravity.CENTER));
            BitmapDrawable d = new BitmapDrawable(getResources(), bm);
            d.setFilterBitmap(false);
            d.setAntiAlias(false);
            return d;
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        ask();
    }

    @Override
    protected void onPause() {
        visible = false;
        Screen.UI.removeCallbacks(tick);
        super.onPause();
    }

    private void ask() {
        Screen.UI.removeCallbacks(tick);
        if (!visible || asking) return;
        if (expired()) {
            qr.setAlpha(.12f);
            top.setText("Codice scaduto");
            bottom.setText("Tocca");
            return;
        }
        asking = true;
        final Pairing p = pairing;
        Screen.IO.execute(() -> {
            String err = null;
            boolean wait = false;
            try {
                Sync.pair(getApplicationContext(), Pairing.rest(), Pairing.app(), BuildInfo.HOST, p.token, p.key);
            } catch (Api.Err e) {
                // 401: il telefono non ha ancora confermato.
                wait = e.status == 401 || "offline".equals(e.code);
                err = e.status == 401 ? null : e.getMessage();
            } catch (Exception e) {
                err = e.getMessage();
            }
            final String msg = err;
            final boolean again = wait;
            runOnUiThread(() -> {
                asking = false;
                if (Store.paired(this)) {
                    pairing = null;
                    RefreshJob.schedule(this);
                    finish();
                    return;
                }
                if (isDestroyed()) return;
                top.setText(msg != null ? msg : "Inquadra con\nil telefono");
                if (again) Screen.UI.postDelayed(tick, 3000);
                else born = 0; // codice consumato: il prossimo tocco ne crea uno nuovo
            });
        });
    }
}
