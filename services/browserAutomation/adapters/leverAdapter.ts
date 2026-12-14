import type { Page } from 'playwright';
import {
  AdapterFillExecutionResult,
  ApplicationPlatformAdapter,
  DetectedFormField,
  MappedFieldPlan,
} from '../types';
import { executeSafeMappingPlans } from './sharedFillExecutor';

/**
 * Lever ATS Application Platform Adapter.
 *
 * Recognizes Lever's distinct application form structure (`jobs.lever.co` / `form.application-form`):
 * - Resume/CV upload (`#resume-upload-input` / `input[type="file"][name="resume"]`)
 * - Single Full Name (`input[name="name"]`), Email (`input[name="email"]`), Phone (`input[name="phone"]`)
 * - Current Company (`input[name="org"]`), Location (`input[name="location"]`)
 * - Links (`urls[LinkedIn]`, `urls[Portfolio]`, `urls[GitHub]`, `urls[Other]`)
 * - Additional information / Cover letter (`textarea[name="comments"]`)
 * - Custom questions (`.application-question` with `.application-label` + `.application-field`)
 * - Lever EEO/Diversity fields (`eeo[...]`) explicitly marked for human review only
 *
 * Never clicks `#btn-submit` or any submit control.
 */
export const leverAdapter: ApplicationPlatformAdapter = {
  metadata: {
    id: 'lever',
    displayName: 'Lever',
    domains: ['jobs.lever.co', 'lever.co'],
    isFillingImplemented: true,
    notes:
      'Recognizes Lever application forms, resume upload, urls[...] links, custom questions, and EEO safeguards.',
  },

  matchesUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host.includes('lever.co');
    } catch {
      return false;
    }
  },

  async detectOnPage(page: Page): Promise<boolean> {
    return page.evaluate<boolean>(`
      (() => {
        const host = window.location.hostname.toLowerCase();
        if (host.includes('lever.co')) return true;
        return Boolean(
          document.querySelector(
            'form.application-form, form[action*="lever.co"], .application-question, [data-lever-form="true"]'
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
            'form.application-form, form[action*="lever.co"], [data-lever-form="true"], main form'
          ) || document;

        const cleanText = function (t) {
          return (t || '')
            .replace(/\\s+/g, ' ')
            .replace(/\\s*[✱*]\\s*$/, '')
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

          // Resolve Lever question labels (.application-question -> .application-label)
          let label = '';
          const questionWrap = el.closest('.application-question, .application-field');
          if (questionWrap) {
            const labelEl = questionWrap.querySelector('.application-label, label');
            if (labelEl && labelEl.textContent) {
              label = cleanText(labelEl.textContent);
            }
          }
          if (!label && el.id) {
            const explicitLabel = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
            if (explicitLabel && explicitLabel.textContent) {
              label = cleanText(explicitLabel.textContent);
            }
          }
          if (!label) {
            const parentLabel = el.closest('label');
            if (parentLabel && parentLabel.textContent) {
              label = cleanText(parentLabel.textContent);
            }
          }
          if (!label) {
            const aria = el.getAttribute('aria-label');
            if (aria) label = cleanText(aria);
          }

          // Fallback mapping for Lever canonical field names
          if (!label) {
            if (nameAttr === 'name') label = 'Full Name';
            else if (nameAttr === 'email') label = 'Email';
            else if (nameAttr === 'phone') label = 'Phone';
            else if (nameAttr === 'org') label = 'Current Company';
            else if (nameAttr === 'location') label = 'Current Location';
            else if (nameAttr === 'resume') label = 'Resume/CV';
            else if (nameAttr === 'comments') label = 'Additional Information / Cover Letter';
            else if (nameAttr.startsWith('urls[') && nameAttr.endsWith(']')) {
              label = nameAttr.slice(5, -1) + ' URL';
            } else if (nameAttr.startsWith('eeo[')) {
              label = 'EEO ' + nameAttr.slice(4, -1);
            }
          }

          let selector = '';
          if (idAttr) {
            selector = '#' + CSS.escape(idAttr);
          } else if (nameAttr) {
            selector = tag + '[name="' + nameAttr.replace(/"/g, '\\\\"') + '"]';
          } else {
            el.setAttribute('data-jobpilot-lever-idx', String(idx));
            selector = tag + '[data-jobpilot-lever-idx="' + idx + '"]';
          }

          const options =
            tag === 'select'
              ? Array.from(el.options)
                  .map(function (o) { return cleanText(o.text); })
                  .filter(Boolean)
              : undefined;

          results.push({
            fieldId: idAttr || nameAttr || ('lever_field_' + idx),
            selector,
            tagName: tag,
            inputType,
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
