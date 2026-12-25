// Footnotes in the infobox: which definition belongs to which number, and what the popup does.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { InfoboxPlugin, start, settle, nextFrame, send } = require('./helpers');

const { extractFootnoteDefinitions } = InfoboxPlugin;
const NOTE = `---
infobox:
  title: "Ada[^1]"
  image: ada.jpg
  caption: "Painted by Alfred[^painter]"
  fields:
    - Known for: "Notes[^1] | Loops[^gone]"
---
[^1]: Born as Ada Byron.
[^painter]: Alfred [[Chalon]].
`;
const popups = () => document.body.querySelectorAll('.infobox-footnote-popover').map(popup => popup.textContent);
const references = env => env.panel().querySelectorAll('.infobox-footnote-link');

test('footnotes work in titles, captions and lists, unknown ones stay as text', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });

    assert.deepEqual(references(env).map(link => link.getAttribute('data-infobox-footnote')), ['1', 'painter', '1']);
    assert.equal(env.panel().querySelectorAll('li')[1].textContent, 'Loops[^gone]');
});

test('the popup shows the definition while the mouse or the focus is there', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });
    const [, painter] = references(env);

    for (const [enter, leave] of [['mouseenter', 'mouseleave'], ['focus', 'blur']]) {
        send(painter, enter);
        send(painter, enter);
        await settle();
        assert.deepEqual(popups(), ['Alfred Chalon.']);
        send(painter, leave);
        assert.deepEqual(popups(), []);
    }
});

test('a popup does not outlive its panel', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });

    send(references(env)[0], 'mouseenter');
    env.fire('layout-change');
    await nextFrame();
    assert.deepEqual(popups(), []);

    send(references(env)[0], 'mouseenter');
    env.plugin.onunload();
    assert.deepEqual(popups(), []);
});

test('without an editor the definitions are read from the note, and again after a change', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });
    delete env.views[0].editor;

    for (const name of ['King', 'Lovelace']) {
        env.write('Ada.md', NOTE.replace('Byron', name));
        await nextFrame(); // reads the note
        await nextFrame(); // shows what it says
        send(references(env)[0], 'mouseenter');
        await settle();
        assert.deepEqual(popups(), [`Born as Ada ${name}.`]);
    }
});

test('definitions are only read outside of code', () => {
    const source = [
        '[^a]: first', '```', '[^b]: in code', '~~~', '[^c]: still in code', '```', '~~~js', '[^d]: in other code', '```', '~~~',
        '[^e]: second', '', '    third paragraph', 'text [^f]: not at the start', '    [^g]: indented'
    ].join('\r\n');
    assert.deepEqual([...extractFootnoteDefinitions(source)], [['a', 'first'], ['e', 'second\n\nthird paragraph']]);
});

test('anything that is not text has no definitions', () => {
    for (const source of [undefined, null, '', 5]) assert.equal(extractFootnoteDefinitions(source).size, 0);
});

// ── Known bugs ───────────────────────────────────────────────────

test('two different footnotes never carry the same number', {
    todo: 'BUG IB-15: names are counted from 1, also when there is a [^1]'
}, async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });
    const [first, painter] = references(env).map(link => link.textContent);
    assert.notEqual(first, painter);
});
