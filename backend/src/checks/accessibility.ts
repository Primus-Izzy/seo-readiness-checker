import { isTag, isText, type AnyNode, type Element } from 'domhandler';
import type { CheckResult } from '../types/seo.js';
import type { ScanContext } from './context.js';

/** Longest piece of page text quoted back inside a message. */
const MAX_QUOTED = 40;

/** Skipped levels named one by one before the message switches to "and N more". */
const MAX_LISTED_SKIPS = 3;

/** Controls that contribute no text of their own to a label that wraps them. */
const WRAPPED_CONTROLS = new Set(['input', 'select', 'textarea', 'button']);

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The text a label contributes of its own, leaving out the controls it wraps,
 * so <label><select><option>Pick</option></select></label> names nothing. One
 * walk over the label's subtree; cloning it and calling .find() was quadratic in
 * the label's child count, which the scanned page controls.
 */
function ownLabelText(label: Element): string {
  let out = '';
  const stack: AnyNode[] = [...label.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop() as AnyNode;
    if (isText(node)) {
      out += node.data;
    } else if (isTag(node) && !WRAPPED_CONTROLS.has(node.tagName)) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
  }
  return clean(out);
}

/** The nearest enclosing element with this tag name, not counting the node itself. */
function enclosing(node: AnyNode, tag: string): Element | null {
  for (let current = node.parent; current; current = current.parent) {
    if (isTag(current) && current.tagName === tag) return current;
  }
  return null;
}

/** Keep a value taken from the scanned page short enough to read. */
function short(text: string, limit = MAX_QUOTED): string {
  const value = clean(text);
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function listOf(items: string[], max: number): string {
  const head = items.slice(0, max);
  const rest = items.length - head.length;
  return rest > 0 ? `${head.join(', ')} and ${rest} more` : head.join(', ');
}

export function accessibilityChecks(ctx: ScanContext): CheckResult[] {
  // Everything here is measured against the text document, which has script,
  // style, noscript, template and svg removed. Markup inside a <template> is
  // inert until a script clones it, so an unlabelled input sitting in one is
  // not a field the user can reach.
  const $ = ctx.$text;
  const { headingSequence, headingTexts } = ctx;
  const out: CheckResult[] = [];

  // ---------------------------------------------------------------- shared

  /** Every id in the document, with the text it would contribute as a label. */
  const textById = new Map<string, string>();
  $('[id]').each((_, el) => {
    const $el = $(el);
    const id = ($el.attr('id') || '').trim();
    // First id wins, the way getElementById resolves a duplicate.
    if (!id || textById.has(id)) return;
    const own =
      clean($el.text()) || ($el.attr('alt') || '').trim() || ($el.attr('value') || '').trim();
    textById.set(id, own);
  });

  /**
   * Does aria-label or aria-labelledby give this element a name?
   *
   * aria-labelledby names an element only when the id it points at exists and
   * carries text. A stale id is worse than no attribute at all, because it
   * looks labelled in the source and announces nothing in the browser.
   */
  const hasAriaName = (labelledby: string, ariaLabel: string): boolean => {
    if (ariaLabel.trim()) return true;
    return labelledby
      .split(/\s+/)
      .filter(Boolean)
      .some((id) => !!textById.get(id));
  };

  // ------------------------------------------------------------ image alt

  // alt="" is the correct way to say "this image is decoration, skip it".
  // alt="   " is not: the attribute is present but empty once trimmed, so a
  // screen reader falls back to announcing the file name.
  let decorative = 0;
  let blank = 0;
  let missing = 0;

  const imgs = $('img');
  imgs.each((_, el) => {
    const alt = $(el).attr('alt');
    if (alt === undefined) missing++;
    else if (alt === '') decorative++;
    else if (!alt.trim()) blank++;
  });

  const total = imgs.length;
  const unnamed = missing + blank;
  const blankNote = blank > 0 ? `, including ${blank} whose alt is only whitespace` : '';

  if (total === 0) {
    out.push({ id: 'image-alt', status: 'info', message: 'No images on the page' });
  } else if (unnamed === 0) {
    out.push({
      id: 'image-alt',
      status: 'pass',
      message:
        decorative > 0
          ? `All ${total} images have alt text or alt="" for decoration`
          : `All ${total} images have alt text`,
      value: total,
    });
  } else {
    out.push({
      id: 'image-alt',
      status: unnamed <= 2 ? 'warning' : 'fail',
      message: `${unnamed} of ${total} images have no alt text${blankNote}`,
      value: unnamed,
    });
  }

  // --------------------------------------------------------- heading order

  if (headingSequence.length === 0) {
    out.push({ id: 'heading-order', status: 'info', message: 'No headings to evaluate' });
  } else {
    // Name the heading each jump lands on, so the reader can find it on the
    // page instead of counting heading tags to work out which one moved.
    const skips: string[] = [];
    for (let i = 1; i < headingSequence.length; i++) {
      const prev = headingSequence[i - 1];
      const curr = headingSequence[i];
      if (curr <= prev + 1) continue;
      const text = clean(headingTexts[i] || '');
      skips.push(
        text ? `H${prev} to H${curr} ("${short(text)}")` : `H${prev} to H${curr}, which has no text`
      );
    }

    const listed = listOf(skips, MAX_LISTED_SKIPS);
    out.push(
      skips.length === 0
        ? { id: 'heading-order', status: 'pass', message: 'Heading levels are used in order' }
        : {
            id: 'heading-order',
            status: 'warning',
            message:
              skips.length === 1
                ? `Heading levels skip from ${listed}`
                : `${skips.length} skipped heading levels: ${listed}`,
            value: listed,
          }
    );
  }

  // ----------------------------------------------------------- form labels

  /** for-attribute targets whose label carries text of its own. */
  const labelledIds = new Set<string>();
  $('label').each((_, el) => {
    const target = ($(el).attr('for') || '').trim();
    if (target && ownLabelText(el)) labelledIds.add(target);
  });

  const fields = $('input, select, textarea').filter((_, el) => {
    const type = ($(el).attr('type') || '').trim().toLowerCase();
    // A hidden field is never announced, and submit and reset buttons fall
    // back to a browser supplied name when they carry no value.
    return type !== 'hidden' && type !== 'submit' && type !== 'reset';
  });

  if (fields.length === 0) {
    out.push({ id: 'form-labels', status: 'info', message: 'No form fields on the page' });
  } else {
    let unlabelled = 0;
    fields.each((_, el) => {
      const $el = $(el);
      const type = ($el.attr('type') || '').trim().toLowerCase();

      if (hasAriaName($el.attr('aria-labelledby') || '', $el.attr('aria-label') || '')) return;
      if (($el.attr('title') || '').trim()) return;

      // An image button takes its name from alt and a push button from value.
      // Neither is named by a <label>, so the general test is the wrong one.
      if (type === 'image') {
        if (!($el.attr('alt') || '').trim()) unlabelled++;
        return;
      }
      if (type === 'button') {
        if (!($el.attr('value') || '').trim()) unlabelled++;
        return;
      }

      const id = ($el.attr('id') || '').trim();
      if (id && labelledIds.has(id)) return;

      // A label may wrap the control instead of pointing at it. It still has
      // to say something: <label><input></label> names nothing.
      const wrapper = enclosing(el, 'label');
      if (wrapper && ownLabelText(wrapper)) return;

      unlabelled++;
    });

    out.push(
      unlabelled === 0
        ? {
            id: 'form-labels',
            status: 'pass',
            message: `All ${fields.length} form field(s) are labelled`,
          }
        : {
            id: 'form-labels',
            status: 'fail',
            message: `${unlabelled} of ${fields.length} form field(s) have no accessible label`,
            value: unlabelled,
          }
    );
  }

  // --------------------------------------------------------- table headers

  const tables = $('table').filter((_, el) => {
    const role = ($(el).attr('role') || '').trim().toLowerCase();
    // A table marked as presentation is a layout grid, not data, so header
    // cells are not the right thing to ask it for.
    return role !== 'presentation' && role !== 'none';
  });

  if (tables.length === 0) {
    out.push({ id: 'table-headers', status: 'info', message: 'No data tables on the page' });
  } else {
    // Each th belongs to its nearest table only, so a th in a nested table does
    // not stand in for headers the outer table lacks. One pass over the th
    // cells replaces a descendant search per table.
    const withOwnHeaders = new Set<Element>();
    $('th').each((_, th) => {
      const table = enclosing(th, 'table');
      if (table) withOwnHeaders.add(table);
    });
    const without = tables.filter((_, el) => !withOwnHeaders.has(el)).length;

    out.push(
      without === 0
        ? {
            id: 'table-headers',
            status: 'pass',
            message: `All ${tables.length} table(s) use header cells`,
          }
        : {
            id: 'table-headers',
            status: 'warning',
            message: `${without} of ${tables.length} table(s) have no th header cells of their own`,
            value: without,
          }
    );
  }

  // ---------------------------------------------------------- iframe title

  const iframes = $('iframe');
  if (iframes.length === 0) {
    out.push({ id: 'iframe-title', status: 'info', message: 'No iframes on the page' });
  } else {
    // aria-label makes the same promise as title: a name announced for the
    // frame. Asking for title alone fails pages that are already accessible.
    const without = iframes.filter((_, el) => {
      const $el = $(el);
      if (($el.attr('title') || '').trim()) return false;
      return !hasAriaName($el.attr('aria-labelledby') || '', $el.attr('aria-label') || '');
    }).length;

    out.push(
      without === 0
        ? {
            id: 'iframe-title',
            status: 'pass',
            message: `All ${iframes.length} iframe(s) have a title`,
          }
        : {
            id: 'iframe-title',
            status: 'warning',
            message: `${without} of ${iframes.length} iframe(s) have no title or aria-label`,
            value: without,
          }
    );
  }

  return out;
}
