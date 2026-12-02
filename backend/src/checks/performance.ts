import type { CheckResult } from '../types/seo.js';
import { hasRelToken, type ScanContext } from './context.js';

/**
 * Every number in this module is a proxy measured from a single server side
 * fetch, not field data and not a Core Web Vital. Response time is the wall
 * clock cost of that fetch, DOM size and HTML size come from the document that
 * came back, and render blocking is counted from the markup. They say something
 * useful about the page, but a real user on a real connection will see different
 * numbers, so the messages have to say what was actually measured.
 */

/** Response time thresholds in milliseconds, from the server side fetch. */
const RESPONSE_WARNING_MS = 1000;
const RESPONSE_FAIL_MS = 2500;

/** HTML document thresholds, held in bytes so a rounded KB never moves a verdict. */
const HTML_WARNING_BYTES = 300 * 1024;
const HTML_FAIL_BYTES = 800 * 1024;

/** DOM element thresholds. */
const DOM_WARNING_ELEMENTS = 1500;
const DOM_FAIL_ELEMENTS = 3000;

/** Render blocking resources in the head. */
const BLOCKING_FAIL_COUNT = 4;

/**
 * Script types the browser actually executes. `module` is deferred by
 * specification, and anything else, including `application/json`, `importmap`
 * and `speculationrules`, is data the parser does not wait on.
 */
const EXECUTABLE_SCRIPT_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'application/ecmascript',
  'text/ecmascript',
  'application/x-javascript',
]);

/**
 * Does this head stylesheet hold up the first paint?
 *
 * `media="print"` and `media="not all"` never apply to the screen, and the
 * standard async pattern (`media="print" onload="this.media='all'"`) exists
 * precisely so the download does not block. Counting either one penalises the
 * optimisation this check is meant to encourage.
 */
function blocksFirstPaint(
  media: string | undefined,
  onload: string | undefined,
  disabled: boolean
): boolean {
  if (disabled) return false;
  const query = (media || '').trim().toLowerCase();
  if (query === 'print' || query === 'not all') return false;
  if (/this\s*\.\s*media/i.test(onload || '')) return false;
  return true;
}

export function performanceChecks(ctx: ScanContext): CheckResult[] {
  const { $, loadTimeMs, htmlBytes, elementCount, images, redirectChain } = ctx;
  const out: CheckResult[] = [];

  // Server response time. This is a proxy: one fetch from this server, timed
  // for the final response only. Redirect hops are charged by the redirect
  // check, so counting them here as well would bill the same delay twice.
  const hops = Math.max(0, redirectChain.length - 1);
  const measured =
    hops > 0
      ? `${loadTimeMs}ms for the final response (the ${hops} redirect hop(s) before it are scored under Redirect Chain)`
      : `${loadTimeMs}ms`;

  if (loadTimeMs <= 0) {
    out.push({
      id: 'response-time',
      status: 'info',
      message: 'No fetch timing was recorded for this scan, so response time was not measured',
    });
  } else if (loadTimeMs < RESPONSE_WARNING_MS) {
    out.push({
      id: 'response-time',
      status: 'pass',
      message: `HTML returned in ${measured} on this server side fetch`,
      value: loadTimeMs,
    });
  } else if (loadTimeMs < RESPONSE_FAIL_MS) {
    out.push({
      id: 'response-time',
      status: 'warning',
      message: `HTML returned in ${measured} on this server side fetch, which visitors notice`,
      value: loadTimeMs,
    });
  } else {
    out.push({
      id: 'response-time',
      status: 'fail',
      message: `HTML took ${measured} on this server side fetch`,
      value: loadTimeMs,
    });
  }

  // HTML size, uncompressed, as the scanner decoded it.
  const kb = Math.round(htmlBytes / 1024);
  if (htmlBytes < HTML_WARNING_BYTES) {
    out.push({
      id: 'html-size',
      status: 'pass',
      message: `HTML document is ${kb}KB uncompressed`,
      value: kb,
    });
  } else if (htmlBytes < HTML_FAIL_BYTES) {
    out.push({
      id: 'html-size',
      status: 'warning',
      message: `HTML document is ${kb}KB uncompressed`,
      value: kb,
    });
  } else {
    out.push({
      id: 'html-size',
      status: 'fail',
      message: `HTML document is ${kb}KB uncompressed, which delays first paint on slow connections`,
      value: kb,
    });
  }

  // Render blocking resources in the head
  const blockingScripts = $('head script[src]').filter((_, el) => {
    const $el = $(el);
    const type = ($el.attr('type') || '').trim().toLowerCase();
    if (!EXECUTABLE_SCRIPT_TYPES.has(type)) return false;
    // Modules are deferred, and a nomodule script never runs in a browser that
    // supports modules, which is every browser that matters for first paint.
    if (type === 'module') return false;
    if ($el.attr('nomodule') !== undefined) return false;
    return $el.attr('defer') === undefined && $el.attr('async') === undefined;
  }).length;

  const headStyles = $('head link[href]').filter((_, el) => {
    const $el = $(el);
    if (!hasRelToken($el.attr('rel'), 'stylesheet')) return false;
    return blocksFirstPaint(
      $el.attr('media'),
      $el.attr('onload'),
      $el.attr('disabled') !== undefined
    );
  }).length;

  const blocking = blockingScripts + headStyles;
  if (blocking === 0) {
    out.push({
      id: 'render-blocking',
      status: 'pass',
      message: 'No render blocking resources in the head',
    });
  } else if (blocking <= BLOCKING_FAIL_COUNT) {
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
  if (elementCount < DOM_WARNING_ELEMENTS) {
    out.push({
      id: 'dom-size',
      status: 'pass',
      message: `${elementCount} DOM elements`,
      value: elementCount,
    });
  } else if (elementCount < DOM_FAIL_ELEMENTS) {
    out.push({
      id: 'dom-size',
      status: 'warning',
      message: `${elementCount} DOM elements`,
      value: elementCount,
    });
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
    // A quarter or fewer is a warning. The old test rounded the allowance up,
    // so a page with one image and no dimensions on it, which shifts on every
    // load, came back as a warning about "25%".
    if (missing === 0) {
      out.push({
        id: 'image-dimensions',
        status: 'pass',
        message: 'All images reserve their layout space',
      });
    } else if (missing * 4 <= images.total) {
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
