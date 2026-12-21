import type { AcceptedPlugin, Rule } from 'postcss';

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

/**
 * Says, for each offset in `cuts`, whether `css` can be cut there into two
 * stylesheets: the offset is outside every block, comment and string, and
 * falls between two rules, not inside a selector or an at-rule's prelude.
 * `cuts` must be in ascending order.
 */
export function cutsBetweenRules(css: string, cuts: number[]): boolean[] {
  const result: boolean[] = [];
  let depth = 0;
  // outside every block: a rule has started that no `{…}` or `;` has ended
  let inPrelude = false;
  let next = 0;
  let i = 0;
  while (next < cuts.length && i < css.length) {
    const betweenRules = depth === 0 && !inPrelude;
    const start = i;
    const char = css[i];
    if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? Infinity : end + 2;
    } else if (char === '"' || char === "'") {
      i++;
      while (i < css.length && css[i] !== char) {
        i += css[i] === '\\' ? 2 : 1;
      }
      i++;
      if (depth === 0) inPrelude = true;
    } else if (char === '\\') {
      i += 2;
      if (depth === 0) inPrelude = true;
    } else {
      i++;
      if (char === '{') {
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
    // A cut inside the token just read splits a comment, a string or an
    // escape. One that never ends reaches past the end of the text.
    for (; next < cuts.length && cuts[next] < i; next++) {
      result.push(betweenRules && cuts[next] === start);
    }
  }
  // what is left are cuts at the very end of the text
  for (; next < cuts.length; next++) {
    result.push(depth === 0 && !inPrelude);
  }
  return result;
}
