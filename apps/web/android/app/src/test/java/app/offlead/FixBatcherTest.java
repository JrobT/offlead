package app.offlead;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.Arrays;
import org.junit.Test;

public class FixBatcherTest {

    @Test
    public void sendsEveryFixAtOnceWhileTheScreenIsOn() {
        FixBatcher<Integer> batcher = new FixBatcher<>(10_000);
        assertEquals(Arrays.asList(1), batcher.offer(1, true, 0));
        assertEquals(Arrays.asList(2), batcher.offer(2, true, 1_000));
    }

    @Test
    public void holdsFixesWithTheScreenOffAndSendsThemTogetherAtMostEvery10s() {
        FixBatcher<Integer> batcher = new FixBatcher<>(10_000);
        assertEquals(Arrays.asList(1), batcher.offer(1, false, 0));
        for (int i = 2; i <= 10; i++) assertNull(batcher.offer(i, false, (i - 1) * 1_000L));
        assertEquals(Arrays.asList(2, 3, 4, 5, 6, 7, 8, 9, 10, 11), batcher.offer(11, false, 10_000));
        assertNull(batcher.offer(12, false, 11_000));
    }

    @Test
    public void sendsWhatItHeldAsSoonAsTheScreenIsBackOn() {
        FixBatcher<Integer> batcher = new FixBatcher<>(10_000);
        batcher.offer(1, false, 0);
        assertNull(batcher.offer(2, false, 1_000));
        assertNull(batcher.offer(3, false, 2_000));
        assertEquals(Arrays.asList(2, 3, 4), batcher.offer(4, true, 3_000));
    }

    @Test
    public void forgetsHeldFixesOnClear() {
        FixBatcher<Integer> batcher = new FixBatcher<>(10_000);
        batcher.offer(1, false, 0);
        assertNull(batcher.offer(2, false, 1_000));
        batcher.clear();
        assertEquals(Arrays.asList(3), batcher.offer(3, true, 2_000));
    }
}
