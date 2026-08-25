import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

export function accessibilityChecks(ctx: ScanContext): CheckResult[] {
  const { $, images, headingSequence } = ctx;
  const out: CheckResult[] = [];

  // Image alt text
  if (images.total === 0) {
    out.push({ id: 'image-alt', status: 'info', message: 'No images on the page' });
  } else if (images.withoutAlt === 0) {
    out.push({
      id: 'image-alt',
      status: 'pass',
      message: `All ${images.total} images have alt attributes`,
      value: images.total,
    });
  } else if (images.withoutAlt <= 2) {
    out.push({
      id: 'image-alt',
      status: 'warning',
      message: `${images.withoutAlt} of ${images.total} images have no alt attribute`,
      value: images.withoutAlt,
    });
  } else {
    out.push({
      id: 'image-alt',
      status: 'fail',
      message: `${images.withoutAlt} of ${images.total} images have no alt attribute`,
      value: images.withoutAlt,
    });
  }

  // Heading order
  if (headingSequence.length === 0) {
    out.push({ id: 'heading-order', status: 'info', message: 'No headings to evaluate' });
  } else {
    const skips: string[] = [];
    for (let i = 1; i < headingSequence.length; i++) {
      const prev = headingSequence[i - 1];
      const curr = headingSequence[i];
      if (curr > prev + 1) skips.push(`H${prev} to H${curr}`);
    }
    out.push(
      skips.length === 0
        ? { id: 'heading-order', status: 'pass', message: 'Heading levels are used in order' }
        : {
            id: 'heading-order',
            status: 'warning',
            message: `${skips.length} skipped heading level(s)`,
            value: skips.slice(0, 3).join(', '),
          }
    );
  }

  // Form labels
  const inputs = $('input, select, textarea').filter((_, el) => {
    const type = ($(el).attr('type') || '').toLowerCase();
    return type !== 'hidden' && type !== 'submit' && type !== 'button' && type !== 'reset' && type !== 'image';
  });
  if (inputs.length === 0) {
    out.push({ id: 'form-labels', status: 'info', message: 'No form fields on the page' });
  } else {
    let unlabelled = 0;
    inputs.each((_, el) => {
      const $el = $(el);
      const id = $el.attr('id');
      const hasLabel = !!id && $(`label[for="${id.replace(/"/g, '\\"')}"]`).length > 0;
      const wrapped = $el.parents('label').length > 0;
      const aria = !!$el.attr('aria-label') || !!$el.attr('aria-labelledby') || !!$el.attr('title');
      if (!hasLabel && !wrapped && !aria) unlabelled++;
    });
    out.push(
      unlabelled === 0
        ? { id: 'form-labels', status: 'pass', message: `All ${inputs.length} form field(s) are labelled` }
        : {
            id: 'form-labels',
            status: 'fail',
            message: `${unlabelled} of ${inputs.length} form field(s) have no accessible label`,
            value: unlabelled,
          }
    );
  }

  // Table headers
  const tables = $('table');
  if (tables.length === 0) {
    out.push({ id: 'table-headers', status: 'info', message: 'No tables on the page' });
  } else {
    const without = tables.filter((_, el) => $(el).find('th').length === 0).length;
    out.push(
      without === 0
        ? { id: 'table-headers', status: 'pass', message: `All ${tables.length} table(s) use header cells` }
        : {
            id: 'table-headers',
            status: 'warning',
            message: `${without} of ${tables.length} table(s) have no th header cells`,
            value: without,
          }
    );
  }

  // Iframe titles
  const iframes = $('iframe');
  if (iframes.length === 0) {
    out.push({ id: 'iframe-title', status: 'info', message: 'No iframes on the page' });
  } else {
    const without = iframes.filter((_, el) => !($(el).attr('title') || '').trim()).length;
    out.push(
      without === 0
        ? { id: 'iframe-title', status: 'pass', message: `All ${iframes.length} iframe(s) have a title` }
        : {
            id: 'iframe-title',
            status: 'warning',
            message: `${without} of ${iframes.length} iframe(s) have no title attribute`,
            value: without,
          }
    );
  }

  return out;
}
