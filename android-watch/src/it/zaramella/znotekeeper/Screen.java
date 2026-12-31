package it.zaramella.znotekeeper;

import android.app.Activity;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Base delle schermate: colonna che scorre con la ghiera, margini e rimpicciolimento ai bordi per lo schermo tondo. */
abstract class Screen extends Activity {
    static final ExecutorService IO = Executors.newSingleThreadExecutor();
    static final Handler UI = new Handler(Looper.getMainLooper());

    ScrollView scroll;
    LinearLayout col;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(true);
        scroll.setFillViewport(true);
        // La ghiera manda gli scatti alla vista con il fuoco: ScrollView li gestisce già.
        scroll.setFocusable(true);
        scroll.setFocusableInTouchMode(true);
        scroll.setDescendantFocusability(ViewGroup.FOCUS_BEFORE_DESCENDANTS);
        col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        int w = getResources().getDisplayMetrics().widthPixels;
        int side = Math.round(w * .075f);
        col.setPadding(side, Math.round(w * .11f), side, Math.round(w * .24f));
        scroll.addView(col, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        scroll.setOnScrollChangeListener((v, x, y, ox, oy) -> curve());
        col.addOnLayoutChangeListener((v, l, t, r, bt, ol, ot, or, ob) -> curve());
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        scroll.requestFocus();
    }

    /** Le righe vicine ai bordi si stringono, così restano dentro il cerchio. */
    private void curve() {
        if (!getResources().getConfiguration().isScreenRound()) return;
        float h = scroll.getHeight();
        if (h == 0) return;
        for (int i = 0; i < col.getChildCount(); i++) {
            View v = col.getChildAt(i);
            float mid = v.getTop() + v.getHeight() / 2f - scroll.getScrollY();
            float off = Math.min(1f, Math.abs(mid - h / 2) / (h / 2));
            // Sotto il 55% di distanza dal centro nessuna riduzione.
            float k = off < .55f ? 0 : (off - .55f) / .45f;
            float s = v.getHeight() > h * .6f ? 1f : 1f - .24f * k;
            v.setScaleX(s);
            v.setScaleY(s);
            v.setAlpha(v.getHeight() > h * .6f ? 1f : 1f - .45f * k);
        }
    }

    int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        return t;
    }

    void addText(String s, int sp, int color, boolean bold) {
        TextView t = text(s, sp, color, bold);
        t.setGravity(Gravity.CENTER);
        col.addView(t, row(6));
    }

    LinearLayout.LayoutParams row(int top) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(top);
        return p;
    }

    /** Pastiglia a tutta larghezza, alta almeno 48dp. */
    TextView chip(String s, boolean primary, Runnable tap) {
        TextView t = text(s, 15, primary ? Tasks.DARK : Tasks.TEXT, primary);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(48));
        t.setPadding(dp(14), dp(8), dp(14), dp(8));
        t.setBackground(pill(primary ? Tasks.ACCENT : Tasks.CARD, 24));
        t.setOnClickListener(v -> tap.run());
        col.addView(t, row(6));
        return t;
    }

    RippleDrawable pill(int color, int radius) {
        GradientDrawable g = new GradientDrawable();
        g.setCornerRadius(dp(radius));
        g.setColor(color);
        return new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), g, null);
    }

    void toast(String s) {
        Toast.makeText(this, s, Toast.LENGTH_LONG).show();
    }

    void buzz() {
        scroll.performHapticFeedback(HapticFeedbackConstants.CONFIRM);
    }
}
