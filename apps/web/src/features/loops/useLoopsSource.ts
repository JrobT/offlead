import type { UseLoops } from './contract';
import { useLoopsFake } from './useLoops.fake';

/**
 * The one seam between the route options screen and where loops come from.
 * Today it is the fake (fixtures); the merge with T10 replaces this line with
 * `export { useLoops } from './useLoops'` and the fake can go.
 */
export const useLoops: UseLoops = useLoopsFake;
