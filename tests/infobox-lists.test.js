// How a field value from the note is shown: as a list, or in one piece.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { start } = require('./helpers');

/** Texts that the panel shows for a value written as YAML: the items of a list, otherwise one text. */
async function shown(value) {
    const env = await start({
        notes: { 'Ada.md': `---\ninfobox:\n  fields:\n    - Field: ${value}\n---\n` }, open: ['Ada.md']
    });
    const field = env.panel().querySelector('.infobox-value');
    const items = field.querySelectorAll('li');
    return (items.length ? items : [field]).map(element => element.textContent);
}

for (const [name, value, texts] of [
    ['YAML list', '[Notes, 1843, true]', ['Notes', '1843', 'true']],
    ['YAML list with one entry', '[Notes]', ['Notes']],
    ['list of links without quotes', '[[[Ada]], [[Charles|Mr. Babbage]]]', ['Ada', 'Mr. Babbage']],
    ['link without quotes', '[[Ada]]', ['Ada']],
    ['numbered lines', '"1. Notes\\n2) Loops"', ['Notes', 'Loops']],
    ['lines with a bullet', '"+ Notes\\n• Loops\\n\\n* Cards"', ['Notes', 'Loops', 'Cards']],
    ['bullets below a heading', '"#### Early\\n- Notes\\n- Loops"', ['#### Early\n- Notes\n- Loops']],
    ['lines without bullets', '"Notes, loops\\nCards | More"', ['Notes, loops\nCards | More']],
    ['pipes', 'Notes | Loops |  | Cards', ['Notes', 'Loops', 'Cards']],
    ['pipes before commas', 'Notes, 1843 | Loops', ['Notes, 1843', 'Loops']],
    ['commas', 'Notes, Loops,, Cards', ['Notes', 'Loops', 'Cards']],
    ['semicolons', 'Notes; Loops', ['Notes', 'Loops']],
    ['links with commas between them', '"[[Ada]], [[Charles|Babbage, Charles]]"', ['Ada', 'Babbage, Charles']],
    ['web links with commas in them', '"[Ada, 1843](https://example.test/a,b), [Notes](https://example.test)"', ['Ada, 1843', 'Notes']],
    ['commas in brackets', 'Notes (first, second)', ['Notes (first, second)']],
    ['text in quotation marks', '"\\"Notes, loops | cards\\""', ['"Notes, loops | cards"']],
    ['date with the month as a word', '"Mar 14, 1879 in Ulm, Germany"', ['Mar 14, 1879 in Ulm, Germany']],
    ['label in front', '"Early: notes, loops"', ['Early: notes, loops']],
    ['zero', '0', ['0']],
    ['nothing', '', ['']]
]) {
    test(`${name} is shown as ${texts.length > 1 ? `${texts.length} items` : 'one text'}`, async () => {
        assert.deepEqual(await shown(value), texts);
    });
}

test('entries with a colon are readable', async () => {
    assert.deepEqual(await shown('\n        - Nobel Prize: 1921\n        - Copley Medal: 1925'), ['Nobel Prize: 1921', 'Copley Medal: 1925']);
});

test('a group of entries is readable', async () => {
    assert.deepEqual(await shown('\n        Prizes: Nobel Prize\n        Medals: [Copley, Franklin]'), ['Prizes: Nobel Prize', 'Medals: Copley, Franklin']);
});

// ── Known bugs ───────────────────────────────────────────────────

for (const value of ['1,80 m', '1,000,000 people', '3,5 kg']) {
    test(`${value} is a number, not a list`, {
        todo: 'BUG IB-10: a comma between digits counts as a separator'
    }, async () => {
        assert.deepEqual(await shown(value), [value]);
    });
}

test('an apostrophe does not keep a list from being split', {
    todo: 'BUG IB-11: it counts as an opening quotation mark, everything after it is one text'
}, async () => {
    assert.deepEqual(await shown("Newton's laws | Optics"), ["Newton's laws", 'Optics']);
});
