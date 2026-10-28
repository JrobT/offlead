package app.offlead;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The decision half of OffleadNativePlugin.networkStatus: a captive Wi-Fi counts as offline. */
public class NetworkStatusTest {

    @Test
    public void validatedInternetIsOnline() {
        assertTrue(OffleadNativePlugin.isOnline(true, true));
    }

    @Test
    public void captiveNetworkIsOffline() {
        assertFalse(OffleadNativePlugin.isOnline(true, false));
    }

    @Test
    public void noInternetCapabilityIsOffline() {
        assertFalse(OffleadNativePlugin.isOnline(false, true));
        assertFalse(OffleadNativePlugin.isOnline(false, false));
    }
}
