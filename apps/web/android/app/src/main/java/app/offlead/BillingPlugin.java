package app.offlead;

import android.app.Activity;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Google Play Billing for Offlead Unlock (SPEC decision 75, DESIGN section 11):
 * the one-time, non-consumable in-app product {@code offlead_unlock}. The page's
 * side is {@code src/lib/entitlement/nativeAdapter.ts} (plugin name `Billing`).
 *
 * <p>Every call resolves, even when Play is unreachable (the page maps that to
 * "offline"); nothing here is logged, stored or sent anywhere: no purchase
 * token, no account, no analytics. One {@link BillingClient} is kept and
 * reconnected on demand.
 */
@CapacitorPlugin(name = "Billing")
public class BillingPlugin extends Plugin {
    private static final String PRODUCT_ID = "offlead_unlock";

    private BillingClient client;
    /** The purchase the page is waiting on, if the Play sheet is open. */
    private PluginCall purchaseCall;

    /** Runs {@code work} once the client is connected; {@code offline} runs if Play cannot be reached. */
    private void withClient(Runnable work, Runnable offline) {
        if (client == null) {
            client = BillingClient.newBuilder(getContext())
                    .setListener(this::onPurchasesUpdated)
                    .enablePendingPurchases(
                            PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                    .build();
        }
        if (client.isReady()) {
            work.run();
            return;
        }
        client.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(BillingResult result) {
                if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    work.run();
                } else {
                    offline.run();
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                // Reconnected on the next call.
            }
        });
    }

    private static JSObject one(String key, Object value) {
        JSObject object = new JSObject();
        object.put(key, value);
        return object;
    }

    private static boolean ownsUnlock(Purchase purchase) {
        return purchase.getProducts().contains(PRODUCT_ID)
                && purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED;
    }

    /** Google refunds a purchase that is not acknowledged within 3 days. */
    private void acknowledge(Purchase purchase, Runnable done) {
        if (purchase.isAcknowledged()) {
            done.run();
            return;
        }
        client.acknowledgePurchase(
                AcknowledgePurchaseParams.newBuilder()
                        .setPurchaseToken(purchase.getPurchaseToken())
                        .build(),
                result -> done.run());
    }

    private void queryOwned(java.util.function.Consumer<Boolean> done, Runnable offline) {
        withClient(
                () -> client.queryPurchasesAsync(
                        QueryPurchasesParams.newBuilder()
                                .setProductType(BillingClient.ProductType.INAPP)
                                .build(),
                        (result, purchases) -> {
                            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                                offline.run();
                                return;
                            }
                            for (Purchase purchase : purchases) {
                                if (ownsUnlock(purchase)) {
                                    acknowledge(purchase, () -> done.accept(true));
                                    return;
                                }
                            }
                            done.accept(false);
                        }),
                offline);
    }

    private void queryDetails(java.util.function.Consumer<ProductDetails> done, Runnable offline) {
        List<QueryProductDetailsParams.Product> products = Collections.singletonList(
                QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(PRODUCT_ID)
                        .setProductType(BillingClient.ProductType.INAPP)
                        .build());
        withClient(
                () -> client.queryProductDetailsAsync(
                        QueryProductDetailsParams.newBuilder().setProductList(products).build(),
                        (result, details) -> {
                            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                                offline.run();
                                return;
                            }
                            List<ProductDetails> list = details.getProductDetailsList();
                            done.accept(list.isEmpty() ? null : list.get(0));
                        }),
                offline);
    }

    @PluginMethod
    public void queryOwned(PluginCall call) {
        queryOwned(
                owned -> call.resolve(one("owned", owned)),
                () -> call.resolve(one("owned", false)));
    }

    @PluginMethod
    public void getPrice(PluginCall call) {
        JSObject none = new JSObject();
        none.put("price", JSObject.NULL);
        queryDetails(
                details -> {
                    ProductDetails.OneTimePurchaseOfferDetails offer =
                            details == null ? null : details.getOneTimePurchaseOfferDetails();
                    if (offer == null) {
                        call.resolve(none);
                    } else {
                        call.resolve(one("price", offer.getFormattedPrice()));
                    }
                },
                () -> call.resolve(none));
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(one("result", "failed"));
            return;
        }
        Runnable offline = () -> call.resolve(one("result", "offline"));
        queryDetails(
                details -> {
                    if (details == null) {
                        call.resolve(one("result", "failed"));
                        return;
                    }
                    List<BillingFlowParams.ProductDetailsParams> params = new ArrayList<>();
                    params.add(BillingFlowParams.ProductDetailsParams.newBuilder()
                            .setProductDetails(details)
                            .build());
                    purchaseCall = call;
                    BillingResult launch = client.launchBillingFlow(
                            activity,
                            BillingFlowParams.newBuilder().setProductDetailsParamsList(params).build());
                    if (launch.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        purchaseCall = null;
                        call.resolve(one("result", mapFailure(launch.getResponseCode())));
                    }
                },
                offline);
    }

    @PluginMethod
    public void restore(PluginCall call) {
        queryOwned(
                owned -> call.resolve(one("result", owned ? "found" : "not-found")),
                () -> call.resolve(one("result", "offline")));
    }

    private static String mapFailure(int code) {
        switch (code) {
            case BillingClient.BillingResponseCode.USER_CANCELED:
                return "cancelled";
            case BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE:
            case BillingClient.BillingResponseCode.SERVICE_DISCONNECTED:
            case BillingClient.BillingResponseCode.BILLING_UNAVAILABLE:
                return "offline";
            default:
                return "failed";
        }
    }

    /** The Play sheet closed: finish the purchase call the page is waiting on. */
    private void onPurchasesUpdated(BillingResult result, List<Purchase> purchases) {
        PluginCall call = purchaseCall;
        purchaseCall = null;
        if (call == null) {
            return;
        }
        int code = result.getResponseCode();
        if (code == BillingClient.BillingResponseCode.OK && purchases != null) {
            for (Purchase purchase : purchases) {
                if (!purchase.getProducts().contains(PRODUCT_ID)) {
                    continue;
                }
                if (purchase.getPurchaseState() == Purchase.PurchaseState.PENDING) {
                    call.resolve(one("result", "pending"));
                    return;
                }
                if (ownsUnlock(purchase)) {
                    acknowledge(purchase, () -> call.resolve(one("result", "success")));
                    return;
                }
            }
            call.resolve(one("result", "failed"));
        } else if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) {
            queryOwned(
                    owned -> call.resolve(one("result", owned ? "success" : "failed")),
                    () -> call.resolve(one("result", "offline")));
        } else {
            call.resolve(one("result", mapFailure(code)));
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (client != null) {
            client.endConnection();
            client = null;
        }
        super.handleOnDestroy();
    }
}
