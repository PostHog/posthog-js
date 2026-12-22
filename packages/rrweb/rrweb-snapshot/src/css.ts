import type { AcceptedPlugin, Rule } from 'postcss';
import type { CssScanState } from './types';

const MEDIA_SELECTOR = /(max|min)-device-(width|height)/;
const MEDIA_SELECTOR_GLOBAL = new RegExp(MEDIA_SELECTOR.source, 'g');

const mediaSelectorPlugin: AcceptedPlugin = {
  postcssPlugin: 'postcss-custom-selectors',
  prepare() {
    return {
      postcssPlugin: 'postcss-custom-selectors',
      AtRule: function (atrule) {
        if (atrule.params.match(MEDIA_SELECTOR_GLOBAL)) {
          atrule.params = atrule.params.replace(MEDIA_SELECTOR_GLOBAL, '$1-$2');
        }
      },
    };
  },
};

// Simplified from https://github.com/giuseppeg/postcss-pseudo-classes/blob/master/index.js
const pseudoClassPlugin: AcceptedPlugin = {
  postcssPlugin: 'postcss-hover-classes',
  prepare: function () {
    const fixed: Rule[] = [];
    return {
      Rule: function (rule) {
        if (fixed.indexOf(rule) !== -1) {
          return;
        }
        fixed.push(rule);
        rule.selectors.forEach(function (selector) {
          if (selector.includes(':hover')) {
            const newSelector = selector.replace(/(?<!\\):hover/g, '.\\:hover');
            if (newSelector !== selector) {
              rule.selector += ',\n' + newSelector;
            }
          }
        });
      },
    };
  },
};

export { mediaSelectorPlugin, pseudoClassPlugin };

export const cssScanStart: CssScanState = {
  depth: 0,
  inPrelude: false,
  inside: '',
  pending: '',
};

/** Reads `css` on from `from` and returns the state at its end. */
export function scanCss(css: string, from: CssScanState): CssScanState {
  let { depth, inPrelude, inside, pending } = from;
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    const before = pending;
    pending = '';
    if (inside === '/*') {
      if (before === '*' && char === '/') inside = '';
      else if (char === '*') pending = '*';
    } else if (before === '\\') {
      // an escaped character, which stands for nothing but itself
    } else if (char === '\\') {
      pending = '\\';
      if (!inside && depth === 0) inPrelude = true;
    } else if (inside) {
      // an unescaped newline ends a string as a bad string (CSS Syntax 4.3.5)
      if (char === inside || '\n\r\f'.includes(char)) inside = '';
    } else if (before === '/' && char === '*') {
      inside = '/*';
    } else {
      // a `/` that opened no comment is part of a rule
      if (before === '/' && depth === 0) inPrelude = true;
      if (char === '/') {
        pending = '/';
      } else if (char === '"' || char === "'") {
        inside = char;
        if (depth === 0) inPrelude = true;
      } else if (char === '{') {
        depth++;
      } else if (char === '}') {
        // a stray `}` outside every block closes nothing
        depth = Math.max(0, depth - 1);
        if (depth === 0) inPrelude = false;
      } else if (char === ';') {
        if (depth === 0) inPrelude = false;
      } else if (depth === 0 && !' \t\n\r\f'.includes(char)) {
        inPrelude = true;
      }
    }
  }
  return { depth, inPrelude, inside, pending };
}

/**
 * Whether the text read so far is a stylesheet on its own: it ends outside
 * every block, comment and string, and between two rules, not inside a
 * selector or an at-rule's prelude.
 */
export function isBetweenRules(state: CssScanState): boolean {
  return (
    state.depth === 0 && !state.inPrelude && !state.inside && !state.pending
  );
}
