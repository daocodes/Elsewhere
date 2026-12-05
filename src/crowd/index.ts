import type { CrowdStore } from './CrowdStore';
import { SimulatedCrowdStore } from './SimulatedCrowdStore';
import { SupabaseCrowdStore } from './SupabaseCrowdStore';

export type { CrowdAnswer, CrowdStore } from './CrowdStore';

/** The one place that decides where crowd data comes from. */
function createCrowdStore(): CrowdStore {
  switch (import.meta.env.VITE_CROWD_BACKEND) {
    case 'supabase':
      return new SupabaseCrowdStore();
    default:
      return new SimulatedCrowdStore();
  }
}

export const crowdStore: CrowdStore = createCrowdStore();
