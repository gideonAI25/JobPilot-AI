import type { Page } from 'playwright';
import {
  AdapterFillExecutionResult,
  ApplicationPlatformAdapter,
  DetectedFormField,
  MappedFieldPlan,
} from '../types';
import { executeSafeMappingPlans } from './sharedFillExecutor';

/**
 * Ashby ATS Application Platform Adapter.
 *
 * Recognizes Ashby's React-based application form structure (`jobs.ashbyhq.com`):
 * - System fields: `_systemfield_name`, `_systemfield_email`, `_systemfield_phone`,
 *   `_systemfield_location`, `_systemfield_resume`
 * - Entry wrappers: `[class*="ashby-application-form-field-entry"]`
 * - Custom questions: text inputs, textareas, native selects
 * - Custom Ashby widgets: segmented radio groups (`[role="radiogroup"]`),
 *   custom location/choice comboboxes (`[role="combobox"]`) flagged clearly as unsupported
 *
 * Never clicks submit controls (`button[type="submit"]`, `[class*="ashby-application-form-submit"]`).
 */
export const ashbyAdapter: ApplicationPlatformAdapter = {
  metadata: {
    id: 'ashby',
    displayName: 'Ashby',
    domains: ['jobs.ashbyhq.com', 'ashbyhq.com'],
    isFillingImplemented: true,
    notes:
      'Recognizes Ashby _systemfield_* controls, resume upload, custom form entries, and React widgets.',
  },

  matchesUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host.includes('ashbyhq.com');
    } catch {
      return false;
    }
  },

  async detectOnPage(page: Page): Promise<boolean> {
    return page.evaluate<boolean>(`
      (() => {
        const host = window.location.hostname.toLowerCase();
        if (host.includes('ashbyhq.com')) return true;
        return Boolean(
          document.querySelector(
            '[class*="ashby-application-form"], input[name^="_systemfield_"], [data-ashby-form="true"]'
          )
        );
      })()
    `);
  },

  async recognizeFields(page: Page): Promise<DetectedFormField[]> {
    // Raw JS string avoids esbuild/tsx __name injection inside Chromium context
    return page.evaluate<DetectedFormField[]>(`
      (() => {
        const results = [];
        const scope =
          document.querySelector(
            '[class*="ashby-application-form"], form[action*="ashby"], [data-ashby-form="true"], main form'
          ) || document;

        const cleanText = function (t) {
          return (t || '')
            .replace(/\\s+/g, ' ')
            .replace(/\\s*(Required|\\*)\\s*$/i, '')
            .trim();
        };

        const elements = Array.from(scope.querySelectorAll('input, textarea, select'));

        for (let idx = 0; idx < elements.length; idx++) {
          const el = elements[idx];
          const tag = el.tagName.toLowerCase();
          const inputType = tag === 'input' ? (el.type || 'text').toLowerCase() : tag;

          if (
            inputType === 'hidden' ||
            inputType === 'submit' ||
            inputType === 'button' ||
            inputType === 'reset' ||
            inputType === 'image'
          ) {
            continue;
          }

          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          const isFileUpload = inputType === 'file';
          const isVisible =
            isFileUpload ||
            (style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              (rect.width > 0 || rect.height > 0));

          const nameAttr = el.getAttribute('name') || '';
          const idAttr = el.id || '';

          let label = '';
          if (idAttr) {
            const explicitLabel = document.querySelector('label[for="' + CSS.escape(idAttr) + '"]');
            if (explicitLabel && explicitLabel.textContent) {
              label = cleanText(explicitLabel.textContent);
            }
          }
          if (!label) {
            const entryWrap = el.closest('[class*="ashby-application-form-field-entry"], [class*="field-entry"], .field');
            const wrapLabel = entryWrap ? entryWrap.querySelector('label, [class*="question-title"]') : null;
            if (wrapLabel && wrapLabel.textContent) {
              label = cleanText(wrapLabel.textContent);
            }
          }
          if (!label) {
            const aria = el.getAttribute('aria-label');
            if (aria) label = cleanText(aria);
          }

          // Canonical Ashby _systemfield_ fallbacks
          if (!label) {
            if (nameAttr === '_systemfield_name' || idAttr === '_systemfield_name') label = 'Full Name';
            else if (nameAttr === '_systemfield_email' || idAttr === '_systemfield_email') label = 'Email';
            else if (nameAttr === '_systemfield_phone' || idAttr === '_systemfield_phone') label = 'Phone';
            else if (nameAttr === '_systemfield_location' || idAttr === '_systemfield_location') label = 'Location';
            else if (nameAttr === '_systemfield_resume' || idAttr === '_systemfield_resume') label = 'Resume';
          }

          let selector = '';
          if (idAttr) {
            selector = '#' + CSS.escape(idAttr);
          } else if (nameAttr) {
            selector = tag + '[name="' + nameAttr.replace(/"/g, '\\\\"') + '"]';
          } else {
            el.setAttribute('data-jobpilot-ashby-idx', String(idx));
            selector = tag + '[data-jobpilot-ashby-idx="' + idx + '"]';
          }

          // Detect React autocomplete combobox inputs separately if flagged with role="combobox"
          const isCustomCombobox =
            el.getAttribute('role') === 'combobox' &&
            el.getAttribute('aria-autocomplete') === 'list';

          const options =
            tag === 'select'
              ? Array.from(el.options)
                  .map(function (o) { return cleanText(o.text); })
                  .filter(Boolean)
              : undefined;

          results.push({
            fieldId: idAttr || nameAttr || ('ashby_field_' + idx),
            selector,
            tagName: tag,
            inputType: isCustomCombobox ? 'custom-combobox' : inputType,
            name: nameAttr,
            id: idAttr,
            label,
            placeholder: el.getAttribute('placeholder') || '',
            ariaLabel: el.getAttribute('aria-label') || '',
            required:
              el.hasAttribute('required') ||
              el.getAttribute('aria-required') === 'true',
            isVisible,
            isDisabled: el.hasAttribute('disabled'),
            currentValue: el.value || '',
            options,
          });
        }

        // Detect custom Ashby button-based Yes/No or Radio groups not using <input>
        const radioGroups = Array.from(
          scope.querySelectorAll('[role="radiogroup"]')
        );
        for (let rIdx = 0; rIdx < radioGroups.length; rIdx++) {
          const group = radioGroups[rIdx];
          if (group.querySelector('input[type="radio"]')) continue;

          const entryWrap = group.closest('[class*="ashby-application-form-field-entry"], .field');
          const wrapLabel = entryWrap ? entryWrap.querySelector('label, [class*="question-title"]') : null;
          const label = cleanText(
            (wrapLabel && wrapLabel.textContent) ||
              group.getAttribute('aria-label') ||
              'Custom Choice Field'
          );

          group.setAttribute('data-jobpilot-ashby-rg', String(rIdx));
          results.push({
            fieldId: group.id || ('ashby_rg_' + rIdx),
            selector: '[data-jobpilot-ashby-rg="' + rIdx + '"]',
            tagName: 'input',
            inputType: 'radio',
            name: '',
            id: group.id || '',
            label,
            placeholder: '',
            ariaLabel: group.getAttribute('aria-label') || '',
            required: false,
            isVisible: true,
            isDisabled: false,
            currentValue: '',
          });
        }

        return results;
      })()
    `);
  },

  async fillFields(
    page: Page,
    plans: MappedFieldPlan[]
  ): Promise<AdapterFillExecutionResult> {
    return executeSafeMappingPlans(page, plans);
  },
};
