import { matchPath, Route, Routes } from 'react-router';
import { WALK_DETAIL_PATH } from '../features/history/paths';
// Read at load, before the router moves on: the lazy loops chunk would see the query too late.
import '../features/loops/bootSearch';
import { LOOPS_PATH } from '../features/loops/contract';
import { SHARED_LOOP_PATH } from '../features/share/sharedLoopBoot';
import { PRIVACY_PATH, TERMS_PATH } from '../features/settings/paths';
import { SUMMARY_PATH, WALKING_PATH } from '../features/walking/paths';
import { INTRO_PATH } from '../features/walk/intro';
import { IntroScreen } from '../features/walk/IntroScreen';
import { WalkScreen } from '../features/walk/WalkScreen';
import { lazyScreen, type LazyScreen } from './lazyScreen';
import { LazyOutlet } from './LazyOutlet';
import { NotFound } from './NotFound';
import { guardImport } from './staleChunk';
import { TabsLayout } from './TabsLayout';
import { DevIndex } from './dev/DevIndex';
import { DevLayout } from './dev/DevLayout';
import { DevPage } from './dev/DevPage';
import { devPagesEnabled } from './dev/registry';

/**
 * Only the Walk screen (home) is in the first load: the app shell budget is
 * 150 KB gzip (SPEC §13), so every other screen is a chunk of its own, fetched
 * on first visit, or ahead of it: `preloadScreens` warms the likely next ones and `prepareRoute`
 * the one a navigation is going to.
 */
const loadWalks = () => guardImport(() => import('../features/history/WalksScreen'));
const loadStats = () => guardImport(() => import('../features/stats/StatsScreen'));
const loadSettings = () => guardImport(() => import('../features/settings/SettingsScreen'));
const loadLoops = () => guardImport(() => import('../features/loops/LoopOptions'));
const loadWalking = () => guardImport(() => import('../features/walking/WalkingScreen'));
const loadSummary = () => guardImport(() => import('../features/summary/SummaryScreen'));
const loadWalkDetail = () => guardImport(() => import('../features/history/WalkDetail'));
const loadShared = () => guardImport(() => import('../features/share/SharedLoopScreen'));
const loadLegal = () => guardImport(() => import('../legal/LegalPage'));

const WalksScreen = lazyScreen(() => loadWalks().then((m) => m.WalksScreen));
const StatsScreen = lazyScreen(() => loadStats().then((m) => m.StatsScreen));
const SettingsScreen = lazyScreen(() => loadSettings().then((m) => m.SettingsScreen));
const LoopOptions = lazyScreen(() => loadLoops().then((m) => m.LoopOptions));
const WalkingScreen = lazyScreen(() => loadWalking().then((m) => m.WalkingScreen));
const SummaryScreen = lazyScreen(() => loadSummary().then((m) => m.SummaryScreen));
const WalkDetail = lazyScreen(() => loadWalkDetail().then((m) => m.WalkDetail));
const SharedLoopScreen = lazyScreen(() => loadShared().then((m) => m.SharedLoopScreen));
const PrivacyPage = lazyScreen(() => loadLegal().then((m) => m.PrivacyPage));
const TermsPage = lazyScreen(() => loadLegal().then((m) => m.TermsPage));

/** Each lazy screen by its route's path (the patterns in AppRoutes below). */
const lazyRoutes: [path: string, screen: LazyScreen][] = [
  ['/walks', WalksScreen],
  ['/stats', StatsScreen],
  ['/settings', SettingsScreen],
  [PRIVACY_PATH, PrivacyPage],
  [TERMS_PATH, TermsPage],
  [LOOPS_PATH, LoopOptions],
  [SHARED_LOOP_PATH, SharedLoopScreen],
  [WALKING_PATH, WalkingScreen],
  [SUMMARY_PATH, SummaryScreen],
  [WALK_DETAIL_PATH, WalkDetail],
];

/**
 * Fetches the chunk of the screen at `pathname` if it is not in yet, so a screen transition's new
 * frame shows the screen rather than an empty Suspense fallback (M1). Undefined when there is
 * nothing to wait for (an eager screen, a chunk already in, no match).
 */
export function prepareRoute(pathname: string): Promise<unknown> | undefined {
  const screen = lazyRoutes.find(([path]) => matchPath(path, pathname))?.[1];
  return screen && !screen.loaded() ? screen.preload() : undefined;
}

/**
 * Once the first screen is up and the browser is idle, fetches the chunks a
 * walker is most likely to open next (the loops screen, the other two tabs),
 * so tapping through still feels instant. Not part of the first load. Skipped
 * where `requestIdleCallback` does not exist (jsdom, some WebViews).
 */
export function preloadScreens(): void {
  if (typeof requestIdleCallback !== 'function') return;
  requestIdleCallback(() => {
    for (const screen of [LoopOptions, WalksScreen, StatsScreen])
      void screen.preload().catch(() => undefined);
  });
}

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
      {/* First run only (SPEC J1 step 1); eager, because a first visit opens on it. */}
      <Route path={INTRO_PATH} element={<IntroScreen />} />
      <Route element={<LazyOutlet />}>
        <Route path="settings" element={<SettingsScreen />} />
        {/* Also built as plain static pages (vite.site.ts), so the Play listing link needs no JS. */}
        <Route path={PRIVACY_PATH} element={<PrivacyPage />} />
        <Route path={TERMS_PATH} element={<TermsPage />} />
        {/* Full-bleed map screens sit outside the tab bar. */}
        <Route path={LOOPS_PATH} element={<LoopOptions />} />
        <Route path={SHARED_LOOP_PATH} element={<SharedLoopScreen />} />
        <Route path={WALKING_PATH} element={<WalkingScreen />} />
        <Route path={SUMMARY_PATH} element={<SummaryScreen />} />
        <Route path={WALK_DETAIL_PATH} element={<WalkDetail />} />
      </Route>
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
