import { StrictMode, lazy, Suspense, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { App } from './App';
import './styles/global.css';

// Dev-only surfaces, chosen by query string (?dev=ui, ?spike=record).
// Owned by the Orchestrator; real routing arrives in T7.
const params = new URLSearchParams(window.location.search);
let Screen: ComponentType = App;
if (params.get('dev') === 'ui') Screen = lazy(() => import('./dev/DevUi'));
if (params.get('spike') === 'record') Screen = lazy(() => import('./spike/RecordSpike'));

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <Suspense fallback={null}>
        <Screen />
      </Suspense>
    </MotionConfig>
  </StrictMode>,
);
