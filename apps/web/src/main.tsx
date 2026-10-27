import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { App } from './app/App';
import { initSettings } from './lib/settings';
import './styles/global.css';

// Global providers live here (lesson T06). Routing is in app/routes.tsx; dev
// pages (/dev/ui, /dev/record, ...) are discovered from src/dev by the registry.
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

// Loads or creates the settings row, reconciles the theme, asks for persistent
// storage. The screens don't wait for it: the theme was already applied by the
// inline script in index.html.
void initSettings();

createRoot(root).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
