import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

export function performanceChecks(ctx: ScanContext): CheckResult[] {
  const { $, loadTimeMs, htmlBytes, elementCount, images } = ctx;
  const out: CheckResult[] = [];

  // Server response time (time to fetch the full HTML document)
  if (loadTimeMs < 1000) {
    out.push({ id: 'response-time', status: 'pass', message: `HTML returned in ${loadTimeMs}ms`, value: loadTimeMs });
  } else if (loadTimeMs < 2500) {
    out.push({
      id: 'response-time',
      status: 'warning',
      message: `HTML returned in ${loadTimeMs}ms, which visitors notice`,
      value: loadTimeMs,
    });
  } else {
    out.push({
      id: 'response-time',
      status: 'fail',
      message: `HTML took ${loadTimeMs}ms to return`,
      value: loadTimeMs,
    });
  }

  // HTML size
  const kb = Math.round(htmlBytes / 1024);
  if (kb < 300) {
    out.push({ id: 'html-size', status: 'pass', message: `HTML document is ${kb}KB`, value: kb });
  } else if (kb < 800) {
    out.push({ id: 'html-size', status: 'warning', message: `HTML document is ${kb}KB`, value: kb });
  } else {
    out.push({
      id: 'html-size',
      status: 'fail',
      message: `HTML document is ${kb}KB, which delays first paint on slow connections`,
      value: kb,
    });
  }

  // Render blocking resources in the head
  // type="module" scripts are deferred by specification, as are defer and async.
  const blockingScripts = $('head script[src]').filter((_, el) => {
    const $el = $(el);
    const type = ($el.attr('type') || '').toLowerCase();
    return (
      $el.attr('defer') === undefined &&
      $el.attr('async') === undefined &&
      type !== 'module'
    );
  }).length;
  const headStyles = $('head link[rel="stylesheet"]').length;
  const blocking = blockingScripts + headStyles;
  if (blocking === 0) {
    out.push({ id: 'render-blocking', status: 'pass', message: 'No render blocking resources in the head' });
  } else if (blocking <= 4) {
    out.push({
      id: 'render-blocking',
      status: 'warning',
      message: `${blockingScripts} blocking script(s) and ${headStyles} stylesheet(s) in the head`,
      value: blocking,
    });
  } else {
    out.push({
      id: 'render-blocking',
      status: 'fail',
      message: `${blockingScripts} blocking script(s) and ${headStyles} stylesheet(s) in the head`,
      value: blocking,
    });
  }

  // DOM size
  if (elementCount < 1500) {
    out.push({ id: 'dom-size', status: 'pass', message: `${elementCount} DOM elements`, value: elementCount });
  } else if (elementCount < 3000) {
    out.push({ id: 'dom-size', status: 'warning', message: `${elementCount} DOM elements`, value: elementCount });
  } else {
    out.push({
      id: 'dom-size',
      status: 'fail',
      message: `${elementCount} DOM elements, which slows layout and scripting`,
      value: elementCount,
    });
  }

  // Image dimensions (layout shift)
  if (images.total === 0) {
    out.push({ id: 'image-dimensions', status: 'info', message: 'No images to evaluate' });
  } else {
    const missing = images.total - images.withDimensions;
    if (missing === 0) {
      out.push({ id: 'image-dimensions', status: 'pass', message: 'All images reserve their layout space' });
    } else if (missing <= Math.ceil(images.total * 0.25)) {
      out.push({
        id: 'image-dimensions',
        status: 'warning',
        message: `${missing} of ${images.total} images have no width and height`,
        value: missing,
      });
    } else {
      out.push({
        id: 'image-dimensions',
        status: 'fail',
        message: `${missing} of ${images.total} images have no width and height, causing layout shift`,
        value: missing,
      });
    }
  }

  return out;
}
