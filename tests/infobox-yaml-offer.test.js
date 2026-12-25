// The offer to put quotes around links, from the broken note to the finished infobox.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { start, settle, nextFrame, click } = require('./helpers');

const broken = (...lines) => ['---', 'status: open', 'infobox:', '  title: Ada', '  fields:', ...lines, '---', 'Text.', ''].join('\n');
const PARENTS = '    - Parents: [[Byron]], [[Annabella|Anna]]';
const open = notes => start({ notes, open: Object.keys(notes) });
const offer = (env, view) => env.panel(view)?.querySelector('button');
const repair = async env => {
    click(offer(env));
    await settle();
    await nextFrame();
};

test('one click repairs the note, and the infobox appears', async () => {
    const env = await open({ 'Ada.md': broken('    - Born: 1815', PARENTS) });
    assert.match(env.panel().textContent, /unquoted wikilink/);

    await repair(env);

    assert.equal(env.note('Ada.md'),
        broken('    - Born: 1815', '    - Parents: "[[Byron]], [[Annabella|Anna]]"'));
    assert.equal(env.panel().textContent, 'AdaBorn1815ParentsByronAnna');
});

test('nothing is offered where quotes do not help, or where there is no infobox', async () => {
    const env = await open({
        'Other error.md': broken(PARENTS, '    - Title: "open'),
        'Comment.md': broken('    - Parents: [[Byron]], [[Annabella]] # unsure'),
        'No infobox.md': '---\nparents: [[Byron]], [[Annabella]]\n---\nText.\n',
        'No properties.md': 'Parents: [[Byron]], [[Annabella]]\n',
        'Rule.md': 'Text.\n\n---\ninfobox: [[Byron]], [[Annabella]]\n---\n'
    });

    for (const view of env.views) assert.equal(env.panel(view), null, view.file.path);
});

test('nothing is offered for a valid note that Obsidian has not read yet', async () => {
    const env = await open({ 'Ada.md': broken('    - Spouse: [[William]]') });
    env.forget('Ada.md');
    env.fire('layout-change');
    await nextFrame();
    assert.equal(env.panel(), null);
});

test('a note that was repaired elsewhere in the meantime is not touched again', async () => {
    const env = await open({ 'Ada.md': broken(PARENTS) });
    const button = offer(env);
    const repaired = broken('    - Parents: "[[Byron]] and [[Annabella]]"');

    env.write('Ada.md', repaired);
    click(button);
    await settle();

    assert.equal(env.note('Ada.md'), repaired);
});

test('text blocks are left alone', async () => {
    const block = ['    - Family: |', '        Parents: [[Byron]], [[Annabella]]', '', '        Spouse: [[William]]', '      # end'];
    const env = await open({ 'Ada.md': broken(PARENTS, ...block, '    - Spouse: [[William]]') });

    await repair(env);

    assert.equal(env.note('Ada.md'),
        broken('    - Parents: "[[Byron]], [[Annabella|Anna]]"', ...block, '    - Spouse: "[[William]]"'));
});

// ── Known bugs ───────────────────────────────────────────────────

test('text blocks inside a list are left alone as well', {
    todo: 'BUG IB-16: they are not recognised, the quotes end up in the text'
}, async () => {
    const block = ['    - Family:', '        - |', '          Spouse: [[William]]'];
    const env = await open({ 'Ada.md': broken(PARENTS, ...block) });

    await repair(env);

    assert.equal(env.note('Ada.md'), broken('    - Parents: "[[Byron]], [[Annabella|Anna]]"', ...block));
});
