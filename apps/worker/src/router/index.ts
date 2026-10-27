import type { Env } from '../env';
import { GraphHopperRouter } from './graphhopper';
import { OrsRouter, ORS_URL } from './ors';
import type { LoopRouter } from './types';

export { RouterError, type LoopRouter, type RouterId, type RouteResult } from './types';

/**
 * The routers to try, in order: GraphHopper first when `GRAPHHOPPER_URL` is
 * set, then ORS when a key is set. Empty = the Worker is not configured.
 */
export function createRouters(env: Env): LoopRouter[] {
  const routers: LoopRouter[] = [];
  if (env.GRAPHHOPPER_URL) {
    routers.push(
      new GraphHopperRouter({
        url: env.GRAPHHOPPER_URL,
        token: env.GRAPHHOPPER_TOKEN,
        profile: env.GRAPHHOPPER_PROFILE,
      }),
    );
  }
  if (env.ORS_API_KEY) routers.push(new OrsRouter(env.ORS_API_KEY, env.ORS_URL || ORS_URL));
  return routers;
}
