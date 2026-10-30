import { useState } from 'react';
import { Navigate } from 'react-router';
import { GoalScreen } from './GoalScreen';
import { INTRO_PATH, introSeen } from './intro';

/**
 * Home (SPEC §9): the goal screen. Kept as the route's name; T9 built it in GoalScreen.
 * A first visit goes to the intro first (SPEC J1 step 1, T34); read once per visit to Walk.
 */
export function WalkScreen() {
  const [seen] = useState(introSeen);
  if (!seen) return <Navigate to={INTRO_PATH} replace />;
  return <GoalScreen />;
}
