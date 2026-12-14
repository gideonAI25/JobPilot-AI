import type { Page } from 'playwright';
import {
  AdapterFillExecutionResult,
  ApplicationPlatformAdapter,
  MappedFieldPlan,
  SupportedPlatform,
} from './types';
import { greenhouseAdapter } from './adapters/greenhouseAdapter';
import { leverAdapter } from './adapters/leverAdapter';
import { ashbyAdapter } from './adapters/ashbyAdapter';
import { executeSafeMappingPlans } from './adapters/sharedFillExecutor';

export { greenhouseAdapter, leverAdapter, ashbyAdapter };

/**
 * Controlled generic test page adapter used to verify Playwright browser session,
 * field recognition, safe mapping, and non-submitting pre-fill mechanics.
 */
export const controlledTestAdapter: ApplicationPlatformAdapter = {
  metadata: {
    id: 'generic-test',
    displayName: 'Controlled Test Page',
    domains: ['127.0.0.1', 'localhost'],
    isFillingImplemented: true,
    notes: 'Safe generic adapter for controlled local test forms only.',
  },
  matchesUrl(url: string) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost';
    } catch {
      return false;
    }
  },
  async fillFields(
    page: Page,
    plans: MappedFieldPlan[]
  ): Promise<AdapterFillExecutionResult> {
    return executeSafeMappingPlans(page, plans);
  },
};

export const unsupportedPlatformAdapter: ApplicationPlatformAdapter = {
  metadata: {
    id: 'unsupported',
    displayName: 'Unsupported Platform',
    domains: [],
    isFillingImplemented: false,
    notes: 'This domain does not yet have a supported application pre-fill adapter.',
  },
  matchesUrl() {
    return false;
  },
};

class PlatformAdapterRegistry {
  private adapters: ApplicationPlatformAdapter[] = [
    greenhouseAdapter,
    leverAdapter,
    ashbyAdapter,
    controlledTestAdapter,
  ];

  getAllMetadata() {
    return this.adapters.map((a) => a.metadata);
  }

  resolveByUrl(
    url: string,
    allowControlledTestPages = false
  ): ApplicationPlatformAdapter {
    for (const adapter of this.adapters) {
      if (adapter.metadata.id === 'generic-test' && !allowControlledTestPages) {
        continue;
      }
      if (adapter.matchesUrl(url)) {
        return adapter;
      }
    }
    return unsupportedPlatformAdapter;
  }

  getById(id: SupportedPlatform): ApplicationPlatformAdapter {
    return (
      this.adapters.find((a) => a.metadata.id === id) ||
      unsupportedPlatformAdapter
    );
  }
}

export const platformAdapterRegistry = new PlatformAdapterRegistry();
