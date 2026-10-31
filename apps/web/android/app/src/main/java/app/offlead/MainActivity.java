package app.offlead;

import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    /** System bar and cutout insets in pixels; bottom is 0 while the keyboard is up. */
    private Insets barInsets = Insets.NONE;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before the bridge starts.
        registerPlugin(OffleadNativePlugin.class);
        registerPlugin(WalkRecorderPlugin.class);
        registerPlugin(ShareFilesPlugin.class);
        registerPlugin(BillingPlugin.class);
        // Edge-to-edge: the window draws under the status bar and the gesture
        // bar, both transparent, so the page's own background (the theme's
        // `bg`) shows there. Which icon colour they use is set from the web
        // side (SystemBars.setStyle), because only the page knows a theme
        // forced in Settings.
        super.onCreate(savedInstanceState);
        // After super.onCreate, not before: BridgeActivity switches from the
        // launch theme to AppTheme.NoActionBar there, and touching the window
        // first makes AppCompat build an action bar from the launch theme.
        EdgeToEdge.enable(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        handleInsets();
    }

    /**
     * Capacitor's own SystemBars inset handling is switched off in
     * capacitor.config.ts. Instead the page is told the insets as CSS
     * variables (--safe-area-inset-*; styles/global.css turns them into
     * padding), the same way on every WebView version: WebViews before 140
     * report env(safe-area-inset-*) as 0. The keyboard lifts the whole page,
     * as adjustResize used to before Android 15 made windows edge-to-edge.
     */
    private void handleInsets() {
        View decor = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (view, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean keyboard = insets.isVisible(WindowInsetsCompat.Type.ime());

            view.setPadding(0, 0, 0, keyboard ? ime.bottom : 0);
            barInsets = Insets.of(bars.left, bars.top, bars.right, keyboard ? 0 : bars.bottom);
            injectInsets();

            // Newer WebViews also read the insets for env(safe-area-inset-*);
            // hand them the same numbers.
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                    barInsets
                )
                .build();
        });

        // The variables live on the page, so set them again after each load.
        getBridge().addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView webView, String url) {
                    injectInsets();
                }
            }
        );
        ViewCompat.requestApplyInsets(decor);
    }

    private void injectInsets() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        // CSS pixels are density-independent pixels.
        float density = getResources().getDisplayMetrics().density;
        String script = String.format(
            Locale.US,
            "var s=document.documentElement.style;" +
            "s.setProperty('--safe-area-inset-top','%.2fpx');" +
            "s.setProperty('--safe-area-inset-right','%.2fpx');" +
            "s.setProperty('--safe-area-inset-bottom','%.2fpx');" +
            "s.setProperty('--safe-area-inset-left','%.2fpx');",
            barInsets.top / density,
            barInsets.right / density,
            barInsets.bottom / density,
            barInsets.left / density
        );
        getBridge().getWebView().evaluateJavascript(script, null);
    }
}
