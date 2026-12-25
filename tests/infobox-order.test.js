// Sorting fields, images and tags in the editor, with the buttons and by dragging.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { start, settle, runTimers, byLabel, send, click, fill, type, tabTo, drag } = require('./helpers');

const NOTE = `---
infobox:
  title: Ada
  tags: [a, b, c]
  images:
    - { label: First, image: 1.jpg }
    - { label: Second, image: 2.jpg }
    - { label: Third, image: 3.jpg }
  fields:
    - section: Life
    - Born: 1815
    - Died: 1852
---
`;

async function openEditor() {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });
    const editor = env.edit();
    return {
        env,
        editor,
        fields: () => env.infobox('Ada.md').fields.map(field => Object.keys(field)[0]).join(' '),
        images: () => env.infobox('Ada.md').images.map(image => image.label).join(' '),
        tags: () => env.infobox('Ada.md').tags.join(' ')
    };
}
const press = async (editor, label, index) => { click(byLabel(editor, label)[index]); await settle(); };
const grab = handle => { send(handle, 'mousedown'); return handle.closest('.infobox-edit-field-row') ?? handle.closest('.infobox-edit-gallery-item'); };

test('the buttons move a field one place, the ones at the ends do nothing', async () => {
    const { editor, fields } = await openEditor();

    await press(editor, 'Move field down', 0);
    assert.equal(fields(), 'Born section Died');
    await press(editor, 'Move field up', 2);
    assert.equal(fields(), 'Born Died section');
    assert.equal(byLabel(editor, 'Field value')[1].value, '1852');

    await press(editor, 'Move field up', 0);
    await press(editor, 'Move field down', 2);
    assert.equal(fields(), 'Born Died section');
});

test('after moving, the inputs belong to the field they show', async () => {
    const { env, editor } = await openEditor();

    await press(editor, 'Move field down', 1);
    fill(byLabel(editor, 'Field value')[0], '27 November 1852');
    await runTimers();

    assert.deepEqual(env.infobox('Ada.md').fields, [{ section: 'Life' }, { Died: '27 November 1852' }, { Born: 1815 }]);
});

test('the buttons move an image one place, the ones at the ends do nothing', async () => {
    const { editor, images } = await openEditor();

    await press(editor, 'Move image up', 2);
    await press(editor, 'Move image down', 0);
    assert.equal(images(), 'Third First Second');
    await press(editor, 'Move image up', 0);
    await press(editor, 'Move image down', 2);
    assert.equal(images(), 'Third First Second');
    assert.deepEqual(byLabel(editor, 'Image path').map(input => input.value), ['3.jpg', '1.jpg', '2.jpg']);
});

test('a field is dragged by its handle, over several places at once', async () => {
    const { editor, fields } = await openEditor();
    const handles = byLabel(editor, 'Drag to reorder');

    assert.equal(drag(grab(handles[0]), handles[2].closest('.infobox-edit-field-row')), true);
    await settle();

    assert.equal(fields(), 'Born Died section');
});

test('an image is dragged by its handle', async () => {
    const { editor, images } = await openEditor();
    const handles = byLabel(editor, 'Drag to reorder image');

    drag(grab(handles[2]), handles[0].closest('.infobox-edit-gallery-item'));
    await settle();

    assert.equal(images(), 'Third First Second');
});

test('a tag is dragged as a whole', async () => {
    const { editor, tags } = await openEditor();
    const pill = tag => byLabel(editor, `Remove tag ${tag}`)[0].closest('.infobox-edit-tag-pill');

    drag(pill('c'), pill('a'));
    await runTimers();

    assert.equal(tags(), 'c a b');
});

for (const [name, handles, input] of [
    ['field', 'Drag to reorder', 'Field value'], ['image', 'Drag to reorder image', 'Image path']
]) {
    test(`a ${name} only moves by its handle, text can still be selected and dragged`, async () => {
        const { env, editor } = await openEditor();
        const [handle, , other] = byLabel(editor, handles);
        const first = grab(handle);
        const last = grab(other);

        for (const type of ['mouseup', 'mouseleave']) {
            grab(handle);
            send(handle, type);
            assert.equal(drag(first, last), false);
        }
        assert.equal(drag(byLabel(editor, input)[0], last), true);
        await settle();
        assert.equal(env.note('Ada.md'), NOTE);
    });
}

test('a drag that is given up, or ends where it began, changes nothing', async () => {
    const { env, editor } = await openEditor();
    const [first, second] = byLabel(editor, 'Drag to reorder');

    send(grab(first), 'dragstart', {});
    send(first.closest('.infobox-edit-field-row'), 'dragend');
    send(second.closest('.infobox-edit-field-row'), 'drop');
    drag(grab(second), second.closest('.infobox-edit-field-row'));
    await settle();

    assert.equal(env.note('Ada.md'), NOTE);
    assert.equal(editor.querySelectorAll('.is-dragging, .is-dragover').length, 0);
});

// ── Known bugs ───────────────────────────────────────────────────

test('after a new label the cursor stays in the value it went to', {
    todo: 'BUG IB-9: the rows are built again, what is typed next goes nowhere'
}, async () => {
    const { env, editor } = await openEditor();
    const [label] = byLabel(editor, 'Field label');

    fill(label, 'Birthday');
    tabTo(label, byLabel(editor, 'Field value')[0]);
    await settle();
    if (document.activeElement !== document.body) type(document.activeElement, ' in London');
    await runTimers();

    assert.deepEqual(env.infobox('Ada.md').fields[1], { Birthday: '1815 in London' });
});

test('several tags can be typed one after another', {
    todo: 'BUG IB-9: the field is built again after the first tag, the next one goes nowhere'
}, async () => {
    const { editor, tags } = await openEditor();

    byLabel(editor, 'Add tag')[0].focus();
    for (const tag of ['engine', 'letters']) {
        if (document.activeElement !== document.body) type(document.activeElement, [...tag, 'Enter']);
        await runTimers();
    }

    assert.equal(tags(), 'a b c engine letters');
});
