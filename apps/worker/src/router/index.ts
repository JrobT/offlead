import type { Env } from '../env';
import { safeUpstreamUrl, upstreamOverride } from '../upstream';
import { GraphHopperRouter } from './graphhopper';
import { OrsRouter, ORS_URL } from './ors';
import type { LoopRouter } from './types';

export {
  RouterError,
  type LoopRouter,
  type RequestOptions,
  type RouterId,
  type RouteResult,
} from './types';

/**
 * The routers to try, in order: GraphHopper first when `GRAPHHOPPER_URL` is
 * set (and is https, or localhost), then ORS when a key is set. Empty = the
 * Worker is not configured.
 */
export function createRouters(env: Env): LoopRouter[] {
  const routers: LoopRouter[] = [];
  if (env.GRAPHHOPPER_URL) {
    const url = safeUpstreamUrl(env.GRAPHHOPPER_URL);
    if (url) {
      routers.push(
        new GraphHopperRouter({
          url,
          token: env.GRAPHHOPPER_TOKEN,
          profile: env.GRAPHHOPPER_PROFILE,
          routeProfile: env.GRAPHHOPPER_ROUTE_PROFILE,
          sendCustomModel: env.GRAPHHOPPER_CUSTOM_MODEL === 'true',
        }),
      );
    } else {
      // The value is not logged: it is a server address, and may hold a credential.
      console.error(JSON.stringify({ cause: 'graphhopper_url_refused' }));
    }
  }
  if (env.ORS_API_KEY) {
    routers.push(new OrsRouter(env.ORS_API_KEY, upstreamOverride(env, env.ORS_URL) ?? ORS_URL));
  }
  return routers;
}
