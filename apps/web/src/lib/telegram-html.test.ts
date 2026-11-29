import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseTelegramHtml,
  safeHref,
  telegramHtmlProblems,
  wrapSelection,
  type TgNode,
} from './telegram-html';

const plain = (nodes: TgNode[]): string =>
  nodes.map((n) => (n.kind === 'text' ? n.text : `[${n.tag}:${plain(n.children)}]`)).join('');

test('parses supported Telegram tags and aliases', () => {
  assert.equal(
    plain(parseTelegramHtml('a <b>bold</b> <strong>too</strong> <em>it</em>')),
    'a [b:bold] [b:too] [i:it]',
  );
  assert.equal(
    plain(parseTelegramHtml('<tg-spoiler>x</tg-spoiler><s>y</s><u>z</u>')),
    '[spoiler:x][s:y][u:z]',
  );
  assert.equal(plain(parseTelegramHtml('<span class="tg-spoiler">hid</span>')), '[spoiler:hid]');
  assert.equal(
    plain(parseTelegramHtml('<blockquote>q</blockquote><pre>p</pre><code>c</code>')),
    '[blockquote:q][pre:p][code:c]',
  );
});

test('nests tags and auto-closes anything left open', () => {
  assert.equal(plain(parseTelegramHtml('<b>one <i>two</i></b>')), '[b:one [i:two]]');
  assert.equal(plain(parseTelegramHtml('<b>never closed')), '[b:never closed]');
});

test('unknown tags and scripts stay inert text, never elements', () => {
  const nodes = parseTelegramHtml('<script>alert(1)</script><img src=x onerror=y>hi');
  assert.ok(nodes.every((n) => n.kind === 'text'));
  assert.equal(
    nodes.map((n) => (n.kind === 'text' ? n.text : '')).join(''),
    '<script>alert(1)</script><img src=x onerror=y>hi',
  );
});

test('decodes the entities Telegram uses', () => {
  assert.equal(plain(parseTelegramHtml('1 &lt; 2 &amp; 3 &gt; 2')), '1 < 2 & 3 > 2');
});

test('links only keep http, https and tg addresses', () => {
  const ok = parseTelegramHtml('<a href="https://engganyo.com/x?a=1&amp;b=2">go</a>')[0];
  assert.ok(ok.kind === 'el' && ok.href === 'https://engganyo.com/x?a=1&b=2');
  const bad = parseTelegramHtml('<a href="javascript:alert(1)">go</a>')[0];
  assert.ok(bad.kind === 'el' && bad.href === undefined);
  assert.equal(safeHref('data:text/html,hi'), null);
  assert.equal(safeHref('tg://resolve?domain=Engganyo'), 'tg://resolve?domain=Engganyo');
});

test('reports markup Telegram would reject', () => {
  assert.deepEqual(telegramHtmlProblems('<b>fine</b> <i>also</i>'), []);
  assert.deepEqual(telegramHtmlProblems('<b>open'), ['<b> is never closed']);
  assert.deepEqual(telegramHtmlProblems('x</b>'), ['</b> closes nothing']);
  assert.deepEqual(telegramHtmlProblems('<div>x</div>'), ['<div> is not supported by Telegram']);
  assert.deepEqual(telegramHtmlProblems('<a href="javascript:alert(1)">x</a>'), [
    'Link needs an https:// address',
  ]);
});

test('wraps the selection or inserts a placeholder', () => {
  const r = wrapSelection('hello world', 6, 11, 'b');
  assert.equal(r.value, 'hello <b>world</b>');
  assert.equal(r.value.slice(r.start, r.end), 'world');
  const empty = wrapSelection('ab', 1, 1, 'i');
  assert.equal(empty.value, 'a<i>text</i>b');
  assert.equal(empty.value.slice(empty.start, empty.end), 'text');
  const link = wrapSelection('see', 0, 3, 'a', 'href="https://engganyo.com"');
  assert.equal(link.value, '<a href="https://engganyo.com">see</a>');
});
