// Typing and pasting in the editor: what it adds by itself, and what it must leave alone.
const assert = require('node:assert/strict');
const { afterEach, test } = require('node:test');
const { obsidian, start, runTimers, byLabel, send, fill, type } = require('./helpers');

let env;
const openField = async (label = 'Field value', text = '') => {
    env = await start({
        notes: { 'Ada.md': '---\ninfobox:\n  title: Ada\n  images: [{ image: ada.jpg }]\n  fields:\n    - Born: 1815\n---\n' },
        open: ['Ada.md']
    });
    const input = byLabel(env.edit(), label)[0];
    fill(input, text);
    return input;
};
const select = (input, text) => {
    const start = input.value.indexOf(text);
    input.focus();
    input.setSelectionRange(start, start + text.length);
};
const selected = input => input.value.slice(input.selectionStart, input.selectionEnd);
const paste = (input, content) => {
    input.focus();
    return send(input, 'paste', { clipboardData: { getData: type => content[type] ?? '' } });
};

afterEach(() => { delete obsidian.htmlToMarkdown; });

for (const text of ['[[Ada]] (1815)', '{x}', '"quoted"', '**bold**', '`code`', '==marked==', '~~gone~~', '[a](b)']) {
    test(`${text} typed key by key ends up exactly like that`, async () => {
        const input = await openField();
        type(input, text);
        assert.equal(input.value, text);
        assert.equal(input.selectionStart, text.length);
    });
}

test('an opening bracket brings the closing one, with the cursor in between', async () => {
    const input = await openField('Title', 'Born ');
    type(input, '[[');
    assert.equal(input.value, 'Born [[]]');
    assert.equal(input.selectionStart, 7);
});

test('selected text is wrapped and stays selected', async () => {
    const input = await openField('Field value', 'by Ada in 1843');
    select(input, 'Ada');
    type(input, '[[');
    assert.equal(input.value, 'by [[Ada]] in 1843');
    assert.equal(selected(input), 'Ada');

    type(input, '*');
    assert.equal(input.value, 'by [[*Ada*]] in 1843');
});

test('Backspace takes back a fresh pair as a whole, and otherwise one character', async () => {
    const input = await openField('Field value', 'f');
    type(input, '(');
    type(input, ['Backspace']);
    assert.equal(input.value, 'f');

    for (const [position, left] of [[1, 'a)'], [2, '()'], [3, '(a']]) {
        fill(input, '(a)');
        input.setSelectionRange(position, position);
        type(input, ['Backspace']);
        assert.equal(input.value, left);
    }

    input.setSelectionRange(0, 0);
    type(input, ['Backspace']);
    assert.equal(input.value, '(a');
});

test('brackets on AltGr, like on a German keyboard, are closed as well', async () => {
    const input = await openField();
    type(input, '[', { ctrlKey: true, altKey: true });
    assert.equal(input.value, '[]');
});

test('other keys and other controls are left alone', async () => {
    const input = await openField('Field value', '()');
    input.setSelectionRange(1, 1);
    for (const key of ['Enter', 'ArrowLeft', 'a', ']']) {
        assert.equal(send(input, 'keydown', { key }).defaultPrevented, false, key);
    }
    const checkbox = input.closest('.infobox-edit-section').parentNode.querySelectorAll('input')
        .find(other => other.type === 'checkbox');
    checkbox.setSelectionRange(0, 0);
    assert.equal(send(checkbox, 'keydown', { key: '(' }).defaultPrevented, false);
});

test('all of it also works where the page has no insert command', async () => {
    const input = await openField('Field value', 'Ada');
    document.execCommand = undefined;
    const press = key => send(input, 'keydown', { key });

    select(input, 'Ada');
    press('[');
    assert.equal(input.value, '[Ada]');
    assert.equal(selected(input), 'Ada');

    input.setSelectionRange(0, 0);
    press('(');
    assert.equal(input.value, '()[Ada]');
    await runTimers();
    assert.deepEqual(env.infobox('Ada.md').fields, [{ Born: '()[Ada]' }]);

    press('Backspace');
    assert.equal(input.value, '[Ada]');
    assert.equal(input.selectionStart, 0);
    await runTimers();
    assert.deepEqual(env.infobox('Ada.md').fields, [{ Born: '[Ada]' }]);
});

// ── Pasting ──────────────────────────────────────────────────────

for (const url of ['https://example.test/ada?a=1#b', ' http://example.test \n', 'mailto:ada@example.test', 'obsidian://open?file=Ada']) {
    test(`${url.trim()} pasted over selected text makes it a link`, async () => {
        const input = await openField('Field value', 'by Ada in 1843');
        select(input, 'Ada');
        assert.equal(paste(input, { 'text/plain': url }).defaultPrevented, true);
        assert.equal(input.value, `by [Ada](${url.trim()}) in 1843`);
        assert.equal(input.value.slice(input.selectionStart), ' in 1843');
    });
}

test('links copied from a page or a note are pasted as links', async () => {
    const input = await openField('Field value', 'See: ');
    paste(input, {
        'text/plain': 'Ada and the engine, letters',
        'text/html': '<p><a class="x" href="https://example.test/ada"><b>Ada</b></a> and ' +
            '<a href="app://obsidian.md/Machines/Engine.md">the engine</a>, <a href="app://obsidian.md/letters.md">letters</a></p>'
    });
    assert.equal(input.value, 'See: [Ada](https://example.test/ada) and [[Machines/Engine|the engine]], [[letters]]');
});

test('the converter of Obsidian is used when there is one, and does no harm when it fails', async () => {
    const html = '<a href="app://obsidian.md/My%20Engine.md">engine</a>';

    obsidian.htmlToMarkdown = () => '**The** [engine](app://obsidian.md/My%20Engine.md)\n';
    let input = await openField();
    paste(input, { 'text/plain': 'The engine', 'text/html': html });
    assert.equal(input.value, '**The** [[My Engine|engine]]');

    obsidian.htmlToMarkdown = () => { throw new Error('broken'); };
    input = await openField();
    paste(input, { 'text/plain': 'The engine', 'text/html': html });
    assert.equal(input.value, '[[My Engine|engine]]');
});

test('everything else is pasted by the browser as it is', async () => {
    const input = await openField('Field value', 'by Ada');
    const html = '<a href="https://example.test">x</a>';
    for (const content of [
        { 'text/plain': 'https://example.test' },
        { 'text/plain': 'plain text', 'text/html': '<b>plain</b> text' },
        { 'text/plain': 'already [[linked]]', 'text/html': html },
        { 'text/plain': 'already [linked](x)', 'text/html': html },
        {}
    ]) assert.equal(paste(input, content).defaultPrevented, false, JSON.stringify(content));

    select(input, 'Ada');
    assert.equal(paste(input, { 'text/plain': 'https://example.test and more' }).defaultPrevented, false);
    assert.equal(input.value, 'by Ada');
});

// ── Known bugs ───────────────────────────────────────────────────

for (const [label, text] of [
    ['Field value', "Newton's laws"], ['Field value', 'E = mc²'], ['Field value', '5" disk'], ['Image path', 'my_photo.jpg'],
    ['Add tag', 'to_read']
]) {
    test(`${text} typed into "${label}" stays as it is`, {
        todo: 'BUG IB-8: quotes and signs always bring a second one, also in the middle of a word'
    }, async () => {
        const input = await openField(label);
        type(input, text);
        assert.equal(input.value, text);
    });
}

test('a copied link to a note with % in its name can be pasted', {
    todo: 'BUG IB-12: decoding the name fails, and nothing is pasted at all'
}, async () => {
    const input = await openField('Field value', 'See ');
    assert.doesNotThrow(() => paste(input, {
        'text/plain': '100% wool', 'text/html': '<a href="app://obsidian.md/100%%20wool.md">100% wool</a>'
    }));
    assert.notEqual(input.value, 'See ');
});
