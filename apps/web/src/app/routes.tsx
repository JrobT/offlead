import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { LOOPS_PATH } from '../features/loops/contract';
import { LoopOptions } from '../features/loops/LoopOptions';
import { SUMMARY_PATH, WALKING_PATH } from '../features/walking/paths';
import { SummaryScreen } from '../features/summary/SummaryScreen';
import { PRIVACY_PATH, SettingsScreen, TERMS_PATH } from '../features/settings/SettingsScreen';
import { PrivacyPage, TermsPage } from '../legal/LegalPage';
import { StatsScreen } from '../features/stats/StatsScreen';
import { WalkScreen } from '../features/walk/WalkScreen';
import { WalkDetail } from '../features/history/WalkDetail';
import { WALK_DETAIL_PATH } from '../features/history/paths';
import { WalksScreen } from '../features/history/WalksScreen';
import { NotFound } from './NotFound';
import { TabsLayout } from './TabsLayout';
import { DevIndex } from './dev/DevIndex';
import { DevLayout } from './dev/DevLayout';
import { DevPage } from './dev/DevPage';
import { devPagesEnabled } from './dev/registry';

// The walking screen pulls in Dexie and the recorder, so it loads on demand like the map.
const WalkingScreen = lazy(() =>
  import('../features/walking/WalkingScreen').then((m) => ({ default: m.WalkingScreen })),
);

/**
 * Screen map (SPEC §9). Walk is home; Walks and Stats are the other tabs;
 * Settings is a page of its own behind the gear on Walk. Dev pages sit
 * outside the tab bar and only exist in dev builds, so in production
 * `/dev/*` falls through to NotFound.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<TabsLayout />}>
        <Route index element={<WalkScreen />} />
        <Route path="walks" element={<WalksScreen />} />
        <Route path="stats" element={<StatsScreen />} />
      </Route>
      <Route path="settings" element={<SettingsScreen />} />
      {/* Also built as plain static pages (vite.site.ts), so the Play listing link needs no JS. */}
      <Route path={PRIVACY_PATH} element={<PrivacyPage />} />
      <Route path={TERMS_PATH} element={<TermsPage />} />
      {/* Full-bleed map screens sit outside the tab bar. */}
      <Route path={LOOPS_PATH} element={<LoopOptions />} />
      <Route
        path={WALKING_PATH}
        element={
          <Suspense fallback={null}>
            <WalkingScreen />
          </Suspense>
        }
      />
      <Route path={SUMMARY_PATH} element={<SummaryScreen />} />
      <Route path={WALK_DETAIL_PATH} element={<WalkDetail />} />
      {devPagesEnabled && (
        <Route element={<DevLayout />}>
          <Route path="dev" element={<DevIndex />} />
          <Route path="dev/:name" element={<DevPage />} />
        </Route>
      )}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
