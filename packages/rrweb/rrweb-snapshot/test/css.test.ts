/**
 * @vitest-environment jsdom
 */
import { describe, it, beforeEach, expect } from 'vitest';
import {
  cssScanStart,
  isBetweenRules,
  mediaSelectorPlugin,
  pseudoClassPlugin,
  scanCss,
} from '../src/css';
import postcss, { type AcceptedPlugin } from 'postcss';
import { JSDOM } from 'jsdom';
import { splitCssText, stringifyStylesheet } from './../src/utils';
import { applyCssSplits } from './../src/rebuild';
import * as fs from 'fs';
import * as path from 'path';
import type {
  serializedElementNodeWithId,
  BuildCache,
  textNode,
} from '../src/types';
import { NodeType } from '@posthog/rrweb-types';
import { Window } from 'happy-dom';

describe('css parser', () => {
  function parse(plugin: AcceptedPlugin, input: string): string {
    const ast = postcss([plugin]).process(input, {});
    return ast.css;
  }

  describe('mediaSelectorPlugin', () => {
    it('selectors without device remain unchanged', () => {
      const cssText =
        '@media only screen and (min-width: 1200px) { .a { width: 10px; }}';
      expect(parse(mediaSelectorPlugin, cssText)).toEqual(cssText);
    });

    it('can adapt media rules to replay context', () => {
      [
        ['min', 'width'],
        ['min', 'height'],
        ['max', 'width'],
        ['max', 'height'],
      ].forEach(([first, second]) => {
        expect(
          parse(
            mediaSelectorPlugin,
            `@media only screen and (${first}-device-${second}: 1200px) { .a { width: 10px; }}`,
          ),
        ).toEqual(
          `@media only screen and (${first}-${second}: 1200px) { .a { width: 10px; }}`,
        );
      });
    });
  });

  describe('pseudoClassPlugin', () => {
    it('parses nested commas in selectors correctly', () => {
      const cssText =
        'body > ul :is(li:not(:first-of-type) a.current, li:not(:first-of-type).active a) {background: red;}';
      expect(parse(pseudoClassPlugin, cssText)).toEqual(cssText);
    });

    it("doesn't ignore :hover within :is brackets", () => {
      const cssText =
        'body > ul :is(li:not(:first-of-type) a:hover, li:not(:first-of-type).active a) {background: red;}';
      expect(parse(pseudoClassPlugin, cssText))
        .toEqual(`body > ul :is(li:not(:first-of-type) a:hover, li:not(:first-of-type).active a),
body > ul :is(li:not(:first-of-type) a.\\:hover, li:not(:first-of-type).active a) {background: red;}`);
    });

    it('should parse selector with comma nested inside ()', () => {
      const cssText =
        '[_nghost-ng-c4172599085]:not(.fit-content).aim-select:hover:not(:disabled, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--disabled, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--invalid, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--active) { border-color: rgb(84, 84, 84); }';
      expect(parse(pseudoClassPlugin, cssText))
        .toEqual(`[_nghost-ng-c4172599085]:not(.fit-content).aim-select:hover:not(:disabled, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--disabled, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--invalid, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--active),
[_nghost-ng-c4172599085]:not(.fit-content).aim-select.\\:hover:not(:disabled, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--disabled, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--invalid, [_nghost-ng-c4172599085]:not(.fit-content).aim-select--active) { border-color: rgb(84, 84, 84); }`);
    });

    it('ignores ( in strings', () => {
      const cssText =
        'li[attr="weirdly("] a:hover, li[attr="weirdly)"] a {background-color: red;}';
      expect(parse(pseudoClassPlugin, cssText))
        .toEqual(`li[attr="weirdly("] a:hover, li[attr="weirdly)"] a,
li[attr="weirdly("] a.\\:hover {background-color: red;}`);
    });

    it('ignores escaping in strings', () => {
      const cssText = `li[attr="weirder\\"("] a:hover, li[attr="weirder\\")"] a {background-color: red;}`;
      expect(parse(pseudoClassPlugin, cssText))
        .toEqual(`li[attr="weirder\\"("] a:hover, li[attr="weirder\\")"] a,
li[attr="weirder\\"("] a.\\:hover {background-color: red;}`);
    });

    it('preserves escaped \\:hover in class names while transforming real :hover pseudo-class', () => {
      const cssText = '.escaped\\:hover\\:classname:hover { color: red; }';
      expect(parse(pseudoClassPlugin, cssText)).toEqual(
        `.escaped\\:hover\\:classname:hover,
.escaped\\:hover\\:classname.\\:hover { color: red; }`,
      );
    });

    it('leaves selectors unchanged when they only contain escaped \\:hover', () => {
      const cssText = '.escaped\\:hover\\:classname { color: white; }';
      expect(parse(pseudoClassPlugin, cssText)).toEqual(cssText);
    });

    it('ignores comma in string', () => {
      const cssText = 'li[attr="has,comma"] a:hover {background: red;}';
      expect(parse(pseudoClassPlugin, cssText)).toEqual(
        `li[attr="has,comma"] a:hover,
li[attr="has,comma"] a.\\:hover {background: red;}`,
      );
    });
  });

  describe('scanCss', () => {
    // `|` marks a cut: the text is scanned one part after the other
    function cut(marked: string): boolean[] {
      let state = cssScanStart;
      return marked
        .split('|')
        .slice(0, -1)
        .map((part) => isBetweenRules((state = scanCss(part, state))));
    }

    it.each([
      ['between two rules', 'a{}|b{}', true],
      ['in the space between two rules', 'a{} | b{}', true],
      ['after a nested block closes', '@media x{a{}}|b{}', true],
      ['after an at-rule without a block', '@import "x";|a{}', true],
      ['after a comment between rules', 'a{} /* x */ |b{}', true],
      ['after a comment that holds a comment opener', 'a{}/* /* */|b{}', true],
      ['after a string that holds an escaped quote', 'a[b="\\""]{}|c{}', true],
      ['after a selector with braces in a string', 'a[b="{"]{}|c{}', true],
      ['after a stray closing brace', '}|a{}', true],
      ['at the end of a whole stylesheet', 'a{}|', true],
      ['inside a declaration block', 'a{b:c;|d:e}', false],
      ['inside a media block', '@media x{a{}|b{}}', false],
      ['inside a selector', '.fo|o{}', false],
      ['after a selector', '.foo |{}', false],
      ['inside an at-rule prelude', '@import "x"|;', false],
      ['inside a comment', 'a{}/* x | y */b{}', false],
      ['inside a comment opener', 'a{}/|* x */b{}', false],
      ['inside a comment closer', 'a{}/* x *|/b{}', false],
      ['after a slash that opens no comment', 'a{}/|b{}', false],
      ['inside a comment that looks closed', 'a{}/*/|b{}', false],
      ['inside a string that holds a closing brace', 'a{b:"}|"}', false],
      ['inside an escape', '.a\\|{b{}', false],
      ['at the end of an open block', 'a{|', false],
      ['at the end of an open comment', 'a{}/* x|', false],
      ['at the end of an open string', 'a{}"x|', false],
      [
        'after a string a newline ends',
        '.bad{content:"unclosed\n}.ok{color:red}|.next{color:blue}',
        true,
      ],
      ['inside a string an escaped newline goes on', 'a{b:"x\\\n}|"}', false],
    ])('%s: %s', (_name, marked, expected) => {
      expect(cut(marked)).toEqual([expected]);
    });

    it('answers for every cut', () => {
      expect(cut('a{}|b{|}|c{}||')).toEqual([true, false, true, true, true]);
    });

    it('reads a mark that is cut in two', () => {
      expect(cut('a{}/|* x *|/|b{}|')).toEqual([false, false, true, true]);
      expect(cut('a{b:"\\|"}"}|')).toEqual([false, true]);
    });
  });
});
