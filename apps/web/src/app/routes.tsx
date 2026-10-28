import { Route, Routes } from 'react-router';
import { LOOPS_PATH } from '../features/loops/contract';
import { LoopOptions } from '../features/loops/LoopOptions';
import { SUMMARY_PATH, WALKING_PATH } from '../features/walking/paths';
import { WalkingPlaceholder } from '../features/walking/WalkingPlaceholder';
import { SummaryScreen } from '../features/summary/SummaryScreen';
import { SettingsScreen } from '../features/settings/SettingsScreen';
import { StatsScreen } from '../features/stats/StatsScreen';
import { WalkScreen } from '../features/walk/WalkScreen';
import { WalksScreen } from '../features/history/WalksScreen';
import { NotFound } from './NotFound';
import { TabsLayout } from './TabsLayout';
import { DevIndex } from './dev/DevIndex';
import { DevLayout } from './dev/DevLayout';
import { DevPage } from './dev/DevPage';
import { devPagesEnabled } from './dev/registry';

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
      {/* Full-bleed map screens sit outside the tab bar. */}
      <Route path={LOOPS_PATH} element={<LoopOptions />} />
      {/* T12 replaces this */}
      <Route path={WALKING_PATH} element={<WalkingPlaceholder />} />
      <Route path={SUMMARY_PATH} element={<SummaryScreen />} />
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
