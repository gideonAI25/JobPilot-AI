import type { Page } from 'playwright';
import { DetectedFormField } from './types';

/**
 * Inspects rendered form controls on a Playwright Page and extracts normalized
 * metadata (label, selector, name, id, type, placeholder, options, visibility).
 * Excludes hidden fields and submit buttons so submit controls are never targeted.
 */
export async function recognizeFormFields(page: Page): Promise<DetectedFormField[]> {
  // Using a raw string expression ensures esbuild/tsx transpiler helpers (e.g. __name)
  // are never injected into the browser execution context.
  const fields = await page.evaluate<DetectedFormField[]>(`
    (() => {
      const results = [];
      const elements = Array.from(document.querySelectorAll('input, textarea, select'));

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
        const isVisible =
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          (rect.width > 0 || rect.height > 0 || inputType === 'file');

        let label = '';
        if (el.id) {
          const explicitLabel = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (explicitLabel && explicitLabel.textContent && explicitLabel.textContent.trim()) {
            label = explicitLabel.textContent.trim();
          }
        }
        if (!label) {
          const parentLabel = el.closest('label');
          if (parentLabel && parentLabel.textContent && parentLabel.textContent.trim()) {
            label = parentLabel.textContent.trim();
          }
        }
        if (!label) {
          const labelledBy = el.getAttribute('aria-labelledby');
          if (labelledBy) {
            label = labelledBy
              .split(/\\s+/)
              .map(function (id) {
                const target = document.getElementById(id);
                return target && target.textContent ? target.textContent.trim() : '';
              })
              .filter(Boolean)
              .join(' ');
          }
        }
        if (!label) {
          const aria = el.getAttribute('aria-label');
          if (aria && aria.trim()) label = aria.trim();
        }
        if (!label) {
          const wrapper = el.closest('div, fieldset, li, td');
          const nearbyLabel = wrapper ? wrapper.querySelector('label, legend') : null;
          if (nearbyLabel && nearbyLabel.textContent && nearbyLabel.textContent.trim()) {
            label = nearbyLabel.textContent.trim();
          }
        }

        let selector = '';
        if (el.id) {
          selector = '#' + CSS.escape(el.id);
        } else {
          const nameAttr = el.getAttribute('name');
          if (nameAttr) {
            selector = tag + '[name="' + nameAttr.replace(/"/g, '\\\\"') + '"]';
          } else {
            el.setAttribute('data-jobpilot-field-idx', String(idx));
            selector = tag + '[data-jobpilot-field-idx="' + idx + '"]';
          }
        }

        const options =
          tag === 'select'
            ? Array.from(el.options)
                .map(function (o) { return o.text.trim(); })
                .filter(Boolean)
            : undefined;

        results.push({
          fieldId: el.id || el.getAttribute('name') || ('field_' + idx),
          selector,
          tagName: tag,
          inputType,
          name: el.getAttribute('name') || '',
          id: el.id || '',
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

      return results;
    })()
  `);

  return fields;
}
