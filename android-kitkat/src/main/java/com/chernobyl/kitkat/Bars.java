package com.chernobyl.kitkat;

import android.app.Activity;
import android.graphics.Insets;
import android.view.View;
import android.view.WindowInsets;

/**
 * From Android 15 an app is drawn under the status and navigation bars and the
 * keyboard no longer resizes it: this keeps a whole screen clear of them, and of
 * a camera cutout. A class of its own, because Android 4.4 cannot load it.
 */
final class Bars implements View.OnApplyWindowInsetsListener {
    /** After setContentView, by way of Ui.insideBars. */
    static void on(Activity a) {
        View all = a.findViewById(android.R.id.content);
        all.setBackgroundColor(Ui.BLACK); // the strips behind the bars, whose icons are light
        all.setOnApplyWindowInsetsListener(new Bars());
    }

    @Override
    public WindowInsets onApplyWindowInsets(View v, WindowInsets w) {
        Insets i = w.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        v.setPadding(i.left, i.top, i.right, i.bottom);
        return WindowInsets.CONSUMED;
    }
}
