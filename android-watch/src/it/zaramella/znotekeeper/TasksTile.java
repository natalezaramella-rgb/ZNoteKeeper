package it.zaramella.znotekeeper;

import static androidx.wear.protolayout.ColorBuilders.argb;
import static androidx.wear.protolayout.DimensionBuilders.dp;
import static androidx.wear.protolayout.DimensionBuilders.expand;
import static androidx.wear.protolayout.DimensionBuilders.sp;

import androidx.annotation.NonNull;
import androidx.concurrent.futures.CallbackToFutureAdapter;
import androidx.wear.protolayout.ActionBuilders;
import androidx.wear.protolayout.LayoutElementBuilders.Box;
import androidx.wear.protolayout.LayoutElementBuilders.Column;
import androidx.wear.protolayout.LayoutElementBuilders.FontStyle;
import androidx.wear.protolayout.LayoutElementBuilders.Image;
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement;
import androidx.wear.protolayout.LayoutElementBuilders.Row;
import androidx.wear.protolayout.LayoutElementBuilders.Spacer;
import androidx.wear.protolayout.LayoutElementBuilders.Text;
import androidx.wear.protolayout.LayoutElementBuilders;
import androidx.wear.protolayout.ModifiersBuilders.Background;
import androidx.wear.protolayout.ModifiersBuilders.Clickable;
import androidx.wear.protolayout.ModifiersBuilders.Corner;
import androidx.wear.protolayout.ModifiersBuilders.Modifiers;
import androidx.wear.protolayout.ModifiersBuilders.Padding;
import androidx.wear.protolayout.ModifiersBuilders.Semantics;
import androidx.wear.protolayout.ResourceBuilders;
import androidx.wear.protolayout.StateBuilders;
import androidx.wear.protolayout.TimelineBuilders;
import androidx.wear.protolayout.TypeBuilders;
import androidx.wear.tiles.RequestBuilders;
import androidx.wear.tiles.TileBuilders;
import androidx.wear.tiles.TileService;

import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Riquadro accanto al quadrante: le prime tre attività dell'elenco scelto, da spuntare lì, e «+». */
public class TasksTile extends TileService {
    private static final String RES = "1", DONE = "done:";
    private static final int SHOWN = 3;
    /** Non quello delle schermate: una chiamata lenta al sito non deve lasciare vuoto il riquadro. */
    private static final ExecutorService OWN = Executors.newSingleThreadExecutor();

    @NonNull
    @Override
    protected ListenableFuture<TileBuilders.Tile> onTileRequest(@NonNull RequestBuilders.TileRequest q) {
        String tap = q.getCurrentState().getLastClickableId();
        return CallbackToFutureAdapter.getFuture(f -> {
            OWN.execute(() -> {
                try {
                    if (tap.startsWith(DONE)) DoneJob.start(this, tap.substring(DONE.length()));
                    f.set(new TileBuilders.Tile.Builder()
                            .setResourcesVersion(RES)
                            .setFreshnessIntervalMillis(30 * 60000L)
                            .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout()))
                            .build());
                } catch (Exception e) {
                    f.setException(e);
                }
            });
            return "riquadro";
        });
    }

    @NonNull
    @Override
    protected ListenableFuture<ResourceBuilders.Resources> onTileResourcesRequest(@NonNull RequestBuilders.ResourcesRequest q) {
        return CallbackToFutureAdapter.getFuture(f -> {
            f.set(new ResourceBuilders.Resources.Builder().setVersion(RES)
                    .addIdToImageMapping("circle", image(R.drawable.ic_circle))
                    .addIdToImageMapping("add", image(R.drawable.ic_add))
                    .build());
            return "immagini";
        });
    }

    private static ResourceBuilders.ImageResource image(int id) {
        return new ResourceBuilders.ImageResource.Builder().setAndroidResourceByResId(
                new ResourceBuilders.AndroidImageResourceByResId.Builder().setResourceId(id).build()).build();
    }

    LayoutElement layout() {
        Column.Builder c = new Column.Builder().setWidth(expand()).setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER);
        if (!Store.paired(this)) {
            c.addContent(text("ZNoteKeeper", 16, Tasks.TEXT, true, 1)).addContent(gap(4))
                    .addContent(text("Tocca per collegare", 14, Tasks.MUTED, false, 2));
            return page(c.build(), "app");
        }
        JSONObject cache = Store.cache(this);
        String list = Tasks.list(this, cache);
        List<Tasks.Row> rows = Tasks.rows(cache, list);
        c.addContent(new Box.Builder().setWidth(dp(120)).addContent(
                text(Tasks.title(cache, list) + (rows.isEmpty() ? "" : " · " + rows.size()), 13, Tasks.ACCENT, true, 1)).build());
        c.addContent(gap(4));
        if (rows.isEmpty()) {
            String err = Store.error(this);
            c.addContent(gap(16)).addContent(text(err != null ? err : "Nessuna attività da fare", 14, Tasks.MUTED, false, 3)).addContent(gap(16));
        }
        for (int i = 0; i < Math.min(SHOWN, rows.size()); i++) {
            // La prima riga sta dove il cerchio è più stretto.
            c.addContent(new Box.Builder().setWidth(expand()).setModifiers(new Modifiers.Builder().setPadding(
                    new Padding.Builder().setStart(dp(i == 0 ? 10 : 0)).setEnd(dp(i == 0 ? 10 : 0)).build()).build()).addContent(line(rows.get(i))).build()).addContent(gap(3));
        }
        c.addContent(gap(2)).addContent(new Row.Builder().setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
                .addContent(add()).build());
        return page(c.build(), "app");
    }

    private LayoutElement page(LayoutElement in, String id) {
        return new Box.Builder().setWidth(expand()).setHeight(expand())
                .setModifiers(new Modifiers.Builder().setClickable(launch(id, MainActivity.class))
                        .setPadding(new Padding.Builder().setStart(dp(14)).setEnd(dp(14)).build()).build())
                .addContent(in).build();
    }

    private LayoutElement line(Tasks.Row r) {
        Column.Builder t = new Column.Builder().setWidth(expand()).setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_START)
                .addContent(left((r.star ? "★ " : "") + r.title, 14, Tasks.TEXT));
        if (!r.meta.isEmpty()) t.addContent(left(r.meta, 11, r.metaColor));
        return new Row.Builder().setWidth(expand()).setHeight(dp(40)).setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
                .setModifiers(new Modifiers.Builder().setBackground(new Background.Builder().setColor(argb(Tasks.CARD))
                                .setCorner(new Corner.Builder().setRadius(dp(20)).build()).build())
                        .setPadding(new Padding.Builder().setEnd(dp(10)).build()).build())
                .addContent(new Box.Builder().setWidth(dp(42)).setHeight(dp(40))
                        .setModifiers(new Modifiers.Builder()
                                .setSemantics(new Semantics.Builder().setContentDescription(new TypeBuilders.StringProp.Builder("Fatto: " + r.title).build()).build())
                                .setClickable(new Clickable.Builder().setId(DONE + r.id)
                                        .setOnClick(new ActionBuilders.LoadAction.Builder().setRequestState(new StateBuilders.State.Builder().build()).build()).build()).build())
                        .addContent(new Image.Builder().setResourceId("circle").setWidth(dp(22)).setHeight(dp(22)).build()).build())
                .addContent(t.build()).build();
    }

    private LayoutElement add() {
        return new Box.Builder().setWidth(dp(52)).setHeight(dp(32))
                .setModifiers(new Modifiers.Builder()
                        .setSemantics(new Semantics.Builder().setContentDescription(new TypeBuilders.StringProp.Builder("Nuova attività").build()).build())
                        .setBackground(new Background.Builder().setColor(argb(Tasks.ACCENT)).setCorner(new Corner.Builder().setRadius(dp(16)).build()).build())
                        .setClickable(launch("add", AddActivity.class)).build())
                .addContent(new Image.Builder().setResourceId("add").setWidth(dp(20)).setHeight(dp(20)).build()).build();
    }

    private Clickable launch(String id, Class<?> a) {
        return new Clickable.Builder().setId(id).setOnClick(new ActionBuilders.LaunchAction.Builder().setAndroidActivity(
                new ActionBuilders.AndroidActivity.Builder().setPackageName(getPackageName()).setClassName(a.getName()).build()).build()).build();
    }

    private static Spacer gap(int h) {
        return new Spacer.Builder().setHeight(dp(h)).build();
    }

    private static Text left(String s, int size, int color) {
        return new Text.Builder().setText(s).setMaxLines(1).setOverflow(LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE)
                .setMultilineAlignment(LayoutElementBuilders.TEXT_ALIGN_START)
                .setFontStyle(new FontStyle.Builder().setSize(sp(size)).setColor(argb(color)).build()).build();
    }

    private static Text text(String s, int size, int color, boolean bold, int lines) {
        return new Text.Builder().setText(s).setMaxLines(lines).setOverflow(LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE)
                .setFontStyle(new FontStyle.Builder().setSize(sp(size)).setColor(argb(color))
                        .setWeight(bold ? LayoutElementBuilders.FONT_WEIGHT_BOLD : LayoutElementBuilders.FONT_WEIGHT_NORMAL).build()).build();
    }
}
