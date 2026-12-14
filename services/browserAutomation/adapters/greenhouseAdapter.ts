import type { Page } from 'playwright';
import {
  AdapterFillExecutionResult,
  ApplicationPlatformAdapter,
  DetectedFormField,
  MappedFieldPlan,
} from '../types';
import { executeSafeMappingPlans } from './sharedFillExecutor';

/**
 * Greenhouse ATS Application Platform Adapter.
 *
 * Supports classic (`boards.greenhouse.io` #application_form) and modern
 * (`job-boards.greenhouse.io`) forms:
 * - First Name, Last Name, Email, Phone, Location
 * - Tailored Resume PDF upload (#resume / job_application[resume])
 * - Cover Letter PDF upload or text area
 * - LinkedIn URL, Portfolio/Website URL
 * - Relevant work history / experience textareas & verified Standard Answers
 *
 * Strictly enforces:
 * - NEVER clicks `#submit_app` or any submit button
 * - NEVER answers demographic/EEO/authorization/salary/availability questions
 * - Explicitly flags custom comboboxes / unsupported controls for candidate review
 */
export const greenhouseAdapter: ApplicationPlatformAdapter = {
  metadata: {
    id: 'greenhouse',
    displayName: 'Greenhouse',
    domains: ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'greenhouse.io'],
    isFillingImplemented: true,
    notes:
      'Recognizes standard Greenhouse applicant fields, document uploads, custom questions, and EEO safeguards.',
  },

  matchesUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host.includes('greenhouse.io');
    } catch {
      return false;
    }
  },

  async detectOnPage(page: Page): Promise<boolean> {
    return page.evaluate<boolean>(`
      (() => {
        const host = window.location.hostname.toLowerCase();
        if (host.includes('greenhouse.io')) return true;
        return Boolean(
          document.querySelector(
            '#application_form, form[action*="greenhouse"], input[name^="job_application["], [data-greenhouse-form="true"]'
          )
        );
      })()
    `);
  },

  async recognizeFields(page: Page): Promise<DetectedFormField[]> {
    // Raw JS string avoids esbuild/tsx __name injection in browser context
    return page.evaluate<DetectedFormField[]>(`
      (() => {
        const results = [];
        const scope =
          document.querySelector('#application_form, form[action*="greenhouse"], [data-greenhouse-form="true"], main form') ||
          document;

        const cleanText = function (t) {
          return (t || '').replace(/\\s+/g, ' ').replace(/\\s*\\*\\s*$/, '').trim();
        };

        const elements = Array.from(scope.querySelectorAll('input, textarea, select'));

        for (let idx = 0; idx < elements.length; idx++) {
          const el = elements[idx];
          const tag = el.tagName.toLowerCase();
          const inputType = tag === 'input' ? (el.type || 'text').toLowerCase() : tag;

          // Exclude hidden fields and all submit/action buttons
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

          // Greenhouse often hides native <input type="file"> behind "Attach" buttons
          const isFileUpload = inputType === 'file';
          const isVisible =
            isFileUpload ||
            (style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              (rect.width > 0 || rect.height > 0));

          // Resolve label following Greenhouse DOM conventions
          let label = '';
          if (el.id) {
            const explicitLabel = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
            if (explicitLabel && explicitLabel.textContent) {
              label = cleanText(explicitLabel.textContent);
            }
          }
          if (!label) {
            const fieldWrap = el.closest('.field, [class*="field"], fieldset');
            const wrapLabel = fieldWrap ? fieldWrap.querySelector('label, legend') : null;
            if (wrapLabel && wrapLabel.textContent) {
              label = cleanText(wrapLabel.textContent);
            }
          }
          if (!label) {
            const aria = el.getAttribute('aria-label');
            if (aria) label = cleanText(aria);
          }

          // Map classic Greenhouse attributes cleanly if label is brief
          const nameAttr = el.getAttribute('name') || '';
          const idAttr = el.id || '';
          if (!label) {
            if (idAttr === 'first_name' || nameAttr.includes('[first_name]')) label = 'First Name';
            else if (idAttr === 'last_name' || nameAttr.includes('[last_name]')) label = 'Last Name';
            else if (idAttr === 'email' || nameAttr.includes('[email]')) label = 'Email';
            else if (idAttr === 'phone' || nameAttr.includes('[phone]')) label = 'Phone';
            else if (idAttr.includes('resume') || nameAttr.includes('[resume]')) label = 'Resume/CV';
            else if (idAttr.includes('cover_letter') || nameAttr.includes('[cover_letter]')) label = 'Cover Letter';
          }

          let selector = '';
          if (el.id) {
            selector = '#' + CSS.escape(el.id);
          } else if (nameAttr) {
            selector = tag + '[name="' + nameAttr.replace(/"/g, '\\\\"') + '"]';
          } else {
            el.setAttribute('data-jobpilot-gh-idx', String(idx));
            selector = tag + '[data-jobpilot-gh-idx="' + idx + '"]';
          }

          const options =
            tag === 'select'
              ? Array.from(el.options)
                  .map(function (o) { return cleanText(o.text); })
                  .filter(Boolean)
              : undefined;

          results.push({
            fieldId: idAttr || nameAttr || ('gh_field_' + idx),
            selector,
            tagName: tag,
            inputType,
            name: nameAttr,
            id: idAttr,
            label,
            placeholder: el.getAttribute('placeholder') || '',
            ariaLabel: el.getAttribute('aria-label') || '',
            required: el.hasAttribute('required') || el.getAttribute('aria-required') === 'true',
            isVisible,
            isDisabled: el.hasAttribute('disabled'),
            currentValue: el.value || '',
            options,
          });
        }

        // Detect custom non-native Greenhouse Select2 / React-Select combobox widgets
        const comboboxes = Array.from(
          scope.querySelectorAll('[role="combobox"]:not(input):not(select), .select2-container')
        );
        for (let cIdx = 0; cIdx < comboboxes.length; cIdx++) {
          const box = comboboxes[cIdx];
          const fieldWrap = box.closest('.field, [class*="field"]');
          const wrapLabel = fieldWrap ? fieldWrap.querySelector('label') : null;
          const label = cleanText(
            (wrapLabel && wrapLabel.textContent) ||
              box.getAttribute('aria-label') ||
              'Custom Select Widget'
          );
          box.setAttribute('data-jobpilot-gh-combo', String(cIdx));
          results.push({
            fieldId: box.id || ('gh_combo_' + cIdx),
            selector: '[data-jobpilot-gh-combo="' + cIdx + '"]',
            tagName: 'select',
            inputType: 'custom-combobox',
            name: '',
            id: box.id || '',
            label,
            placeholder: '',
            ariaLabel: box.getAttribute('aria-label') || '',
            required: false,
            isVisible: true,
            isDisabled: false,
            currentValue: '',
            options: [],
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
