// What the editor and the two commands write into the note.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { start, settle, runTimers, timers, modals, notices, byLabel, click, fill, type, tabTo } = require('./helpers');

const NOTE = `---
status: open
infobox:
  supertitle: Engineer
  title: Ada
  subtitle: Mathematician
  image: ada.jpg
  caption: A portrait
  tags: [science, history]
  note: kept by hand
  fields:
    - section: Life
    - Born: "1815"
    - Known for: [Notes, Loops]
---
Text of the note.

---
infobox: not this one
`;

const openEditor = async (note = NOTE, options) => {
    const env = await start({ notes: { 'Ada.md': note }, open: ['Ada.md'], ...options });
    return { env, editor: env.edit(), infobox: () => env.infobox('Ada.md') };
};
const one = (editor, label, index = 0) => byLabel(editor, label)[index];
const add = async (editor, label) => { click(one(editor, label)); await settle(); };

test('an edit is saved by itself and leaves everything else in the note alone', async () => {
    const { env, editor, infobox } = await openEditor();
    const before = infobox();

    fill(one(editor, 'Title'), 'Ada Lovelace');
    assert.equal(infobox().title, 'Ada');
    await runTimers();

    assert.deepEqual(infobox(), { ...before, title: 'Ada Lovelace' });
    assert.equal(env.properties('Ada.md').status, 'open');
    assert.equal(env.body('Ada.md'), 'Text of the note.\n\n---\ninfobox: not this one\n');
});

test('a detail that is emptied disappears from the note', async () => {
    const { editor, infobox } = await openEditor();

    fill(one(editor, 'Supertitle'), '');
    fill(one(editor, 'Subtitle'), '');
    await runTimers();

    assert.equal('supertitle' in infobox(), false);
    assert.equal('subtitle' in infobox(), false);
    assert.equal(infobox().title, 'Ada');
});

test('closing the editor right after typing still saves', async () => {
    const { editor, infobox } = await openEditor();

    fill(one(editor, 'Title'), 'Ada Lovelace');
    fill(one(editor, 'Field value'), '10 December 1815');
    modals[0].close();
    await runTimers();

    assert.equal(infobox().title, 'Ada Lovelace');
    assert.deepEqual(infobox().fields[1], { Born: '10 December 1815' });
});

test('"Save" writes at once, closes the editor and leaves no autosave behind', async () => {
    const { editor, infobox } = await openEditor();

    fill(one(editor, 'Title'), 'Ada Lovelace');
    fill(one(editor, 'Field value'), '1815 in London');
    fill(one(editor, 'Tab label'), 'Portrait');
    click(one(editor, 'Remove tag history'));
    click(one(editor, 'Save infobox'));
    await settle();

    assert.deepEqual(infobox(), {
        supertitle: 'Engineer',
        title: 'Ada Lovelace',
        subtitle: 'Mathematician',
        images: [{ label: 'Portrait', image: 'ada.jpg', caption: 'A portrait' }],
        tags: ['science'],
        note: 'kept by hand',
        fields: [{ section: 'Life' }, { Born: '1815 in London' }, { 'Known for': ['Notes', 'Loops'] }]
    });
    assert.equal(modals.length, 0);
    assert.equal(timers.size, 0);
});

test('a failed "Save" keeps the editor open with everything in it, and the next one works', async t => {
    const { env, editor, infobox } = await openEditor();
    t.mock.method(console, 'error', () => {});
    fill(one(editor, 'Title'), 'Ada Lovelace');

    env.failWith(new Error('locked'));
    click(one(editor, 'Save infobox'));
    await settle();
    assert.equal(modals.length, 1);
    assert.match(editor.textContent, /Could not save/);
    assert.equal(infobox().title, 'Ada');

    env.failWith();
    click(one(editor, 'Save infobox'));
    await settle();
    assert.equal(modals.length, 0);
    assert.equal(infobox().title, 'Ada Lovelace');
});

test('what is typed while a "Save" failed is not lost', async t => {
    const { env, editor, infobox } = await openEditor();
    t.mock.method(console, 'error', () => {});
    env.failWith(new Error('locked'));
    fill(one(editor, 'Subtitle'), 'Mathematician');
    click(one(editor, 'Save infobox'));
    await settle();

    env.failWith();
    fill(one(editor, 'Title'), 'Ada Lovelace');
    await runTimers();

    assert.deepEqual([infobox().title, infobox().subtitle], ['Ada Lovelace', 'Mathematician']);
});

test('labels and values of a field are written as typed', async () => {
    const { editor, infobox } = await openEditor();

    fill(one(editor, 'Field label'), 'Date of birth');
    tabTo(one(editor, 'Field label'), one(editor, 'Field value'));
    await settle();
    fill(one(editor, 'Field value'), '10 December 1815\nLondon: "home" # not a comment\n[[Byron]]');
    fill(one(editor, 'Section title'), 'Early life');
    await runTimers();

    assert.deepEqual(infobox().fields, [
        { section: 'Early life' },
        { 'Date of birth': '10 December 1815\nLondon: "home" # not a comment\n[[Byron]]' },
        { 'Known for': ['Notes', 'Loops'] }
    ]);
});

test('a new label keeps the value, also one that was typed a moment before', async () => {
    const { editor, infobox } = await openEditor();

    fill(one(editor, 'Field value'), 'in London');
    fill(one(editor, 'Field label'), '  Place  ');
    tabTo(one(editor, 'Field label'), one(editor, 'Field value'));
    await settle();
    await runTimers();

    assert.deepEqual(infobox().fields[1], { Place: 'in London' });
});

test('a field never ends up without a label', async () => {
    const { editor, infobox } = await openEditor();

    fill(one(editor, 'Field label'), '   ');
    tabTo(one(editor, 'Field label'), one(editor, 'Field value'));
    await settle();

    assert.deepEqual(infobox().fields[1], { Label: '1815' });
    assert.equal(one(editor, 'Field label').value, 'Label');
});

test('fields and sections can be added, duplicated and removed', async () => {
    const { editor, infobox } = await openEditor();

    await add(editor, 'Add label');
    await add(editor, 'Add section');
    assert.deepEqual(infobox().fields.slice(3), [{ 'New label': 'Value' }, { section: 'New section' }]);

    click(one(editor, 'Duplicate field', 1));
    await settle();
    fill(one(editor, 'Field value', 2), '- Letters');
    await runTimers();
    assert.deepEqual(infobox().fields.slice(1, 4), [
        { Born: '1815' }, { 'Known for': ['Notes', 'Loops'] }, { 'Known for': '- Letters' }
    ]);

    click(one(editor, 'Delete field'));
    await settle();
    click(one(editor, 'Delete section'));
    await settle();
    assert.deepEqual(infobox().fields, [
        { 'Known for': ['Notes', 'Loops'] }, { 'Known for': '- Letters' }, { 'New label': 'Value' }, { section: 'New section' }
    ]);
    assert.equal(byLabel(editor, 'Field value').length, 3);
});

test('entries that the editor cannot show stay in the note', async () => {
    const { editor, infobox } = await openEditor(
        '---\ninfobox:\n  title: Ada\n  fields:\n    - Just a line\n    - Born: 1815\n    -\n    - Died: 1852\n---\n');

    assert.equal(byLabel(editor, 'Field value').length, 2);
    fill(one(editor, 'Field value', 1), 'in 1852');
    await runTimers();

    assert.deepEqual(infobox().fields, ['Just a line', { Born: 1815 }, null, { Died: 'in 1852' }]);
});

test('tags are added with Enter, comma or the button, without # and only once', async () => {
    const { editor, infobox } = await openEditor();

    type(one(editor, 'Add tag'), [...'#maths', 'Enter']);
    type(one(editor, 'Add tag'), 'loops,');
    fill(one(editor, 'Add tag'), 'women, science #notes');
    click(one(editor, 'Add tag', 1));
    await runTimers();

    assert.deepEqual(infobox().tags, ['science', 'history', 'maths', 'loops', 'women', 'notes']);
});

test('tags of other notes are suggested, except those already there', async () => {
    const { editor } = await openEditor(NOTE, {
        notes: {
            'Ada.md': NOTE, 'A.md': '---\ntags: [science, "#engine"]\ninfobox:\n  tags: loops, women\n---\n', 'B.md': 'Text #letters\n'
        }
    });
    const suggestions = editor.querySelector('datalist');

    assert.equal(byLabel(editor, 'Add tag')[0].getAttribute('list'), suggestions.id);
    assert.deepEqual(suggestions.querySelectorAll('option').map(option => option.value), ['engine', 'letters', 'loops', 'women']);
});

test('removing the last tag removes the list', async () => {
    const { editor, infobox } = await openEditor();

    click(one(editor, 'Remove tag science'));
    click(one(editor, 'Remove tag history'));
    await runTimers();

    assert.equal('tags' in infobox(), false);
    assert.equal('showTags' in infobox(), false);
});

test('tags written as text become a list with the first change', async () => {
    const { editor, infobox } = await openEditor('---\ninfobox:\n  title: Ada\n  tags: "#science, history"\n---\n');

    click(one(editor, 'Remove tag science'));
    await runTimers();

    assert.deepEqual(infobox().tags, ['history']);
});

test('tags can be hidden and shown again', async () => {
    const { editor, infobox } = await openEditor();
    const checkbox = editor.querySelectorAll('input').find(input => input.type === 'checkbox');
    assert.equal(checkbox.checked, true);

    for (const shown of [false, true]) {
        checkbox.checked = shown;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        await runTimers();
        assert.equal(infobox().showTags, shown);
    }
});

test('a single image turns into a gallery once a second one is added', async () => {
    const { editor, infobox } = await openEditor();

    await add(editor, 'Add image');
    const added = { label: '', image: '', caption: '' };
    for (const [label, key, text] of [
        ['Image path', 'image', 'engine.png'], ['Tab label', 'label', 'Engine'], ['Image caption', 'caption', 'A model']
    ]) {
        fill(one(editor, label, 1), text);
        await runTimers();
        added[key] = text;
        assert.deepEqual(infobox().images, [{ label: '', image: 'ada.jpg', caption: 'A portrait' }, added]);
    }
    assert.equal('image' in infobox(), false);
    assert.equal('caption' in infobox(), false);
});

test('an image chosen from the vault is saved with its folder', async () => {
    const { editor, infobox } = await openEditor(NOTE, { attachments: ['Scan.pdf', 'Pictures/engine.PNG', 'a.webp'] });

    click(one(editor, 'Browse vault images'));
    const suggest = modals.at(-1);
    assert.deepEqual(suggest.getItems().map(file => suggest.getItemText(file)), ['Pictures/engine.PNG', 'a.webp']);
    suggest.onChooseItem(suggest.getItems()[0]);
    await runTimers();

    assert.equal(infobox().images[0].image, 'Pictures/engine.PNG');
    assert.equal(one(editor, 'Image path').value, 'Pictures/engine.PNG');
});

for (const [name, note] of [
    ['image', NOTE], ['image of a list', '---\ninfobox:\n  title: Ada\n  images: [{ image: ada.jpg }]\n---\n']
]) {
    test(`removing the last ${name} leaves nothing of it in the note`, async () => {
        const { editor, infobox } = await openEditor(note);

        click(one(editor, 'Remove image'));
        await settle();

        for (const key of ['image', 'images', 'caption']) assert.equal(key in infobox(), false, key);
        assert.match(editor.textContent, /No images added yet/);
    });
}

// ── Commands ─────────────────────────────────────────────────────

test('"Add infobox" starts with the name of the note and keeps the rest', async () => {
    const env = await start({
        notes: { 'People/Grace Hopper.md': '---\nstatus: open\n---\nText.\n', 'Empty.md': '' },
        open: ['People/Grace Hopper.md']
    });

    assert.equal(env.command('add-infobox'), true);
    await settle();
    assert.deepEqual(env.properties('People/Grace Hopper.md'),
        { status: 'open', infobox: { title: 'Grace Hopper', fields: [] } });
    assert.equal(env.body('People/Grace Hopper.md'), 'Text.\n');
    assert.equal(one(modals[0].modalEl, 'Title').value, 'Grace Hopper');
});

test('"Add infobox" opens an infobox that is already there and changes nothing', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });

    env.command('add-infobox');
    await settle();

    assert.equal(env.note('Ada.md'), NOTE);
    assert.equal(one(modals[0].modalEl, 'Subtitle').value, 'Mathematician');
    assert.equal(byLabel(modals[0].modalEl, 'Field value').length, 2);
});

test('"Remove infobox" is only offered with an infobox and removes nothing else', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE, 'Plain.md': 'Text.\n' }, open: ['Ada.md', 'Plain.md'] });

    assert.equal(env.command('remove-infobox'), true);
    await settle();
    assert.deepEqual(env.properties('Ada.md'), { status: 'open' });
    assert.equal(env.body('Ada.md'), 'Text of the note.\n\n---\ninfobox: not this one\n');

    assert.equal(env.command('remove-infobox'), false);
    env.app.workspace.active = env.views[1].file;
    assert.equal(env.command('remove-infobox'), false);
    env.app.workspace.active = null;
    assert.equal(env.command('remove-infobox'), false);
    assert.equal(env.command('add-infobox'), false);
});

test('"Add infobox" never replaces an infobox that Obsidian has not read yet', async () => {
    const env = await start({ notes: { 'Ada.md': NOTE }, open: ['Ada.md'] });
    const before = env.infobox('Ada.md');
    env.forget('Ada.md');

    env.command('add-infobox');
    await settle();

    assert.deepEqual(env.infobox('Ada.md'), before);
    assert.equal(byLabel(modals[0].modalEl, 'Field value').length, 2);
});

test('"Add infobox" says so when the note cannot take one, and opens no editor', async t => {
    t.mock.method(console, 'error', () => {});
    const note = '---\ninfobox: [\n---\nText.\n';
    const env = await start({ notes: { 'Ada.md': note }, open: ['Ada.md'] });
    env.failWith(new Error('Broken properties'));

    env.command('add-infobox');
    await settle();

    assert.equal(env.note('Ada.md'), note);
    assert.equal(modals.length, 0);
    assert.deepEqual(notices, ['Could not add an infobox. Please check the properties of this note.']);
});

for (const [name, value, kept] of [
    ['entries with a colon', '\n        - Nobel Prize: 1921\n        - Copley Medal: 1925', '- Nobel Prize: 1921\n- Copley Medal: 1925'],
    ['groups', '\n        Prizes: [Nobel Prize]\n        Medals: [Copley, "[[Franklin]]"]', '- Prizes: Nobel Prize\n- Medals: Copley, [[Franklin]]'],
    ['a link in a group', '\n        Prize: [[Nobel Prize]]', '- Prize: [[Nobel Prize]]']
]) {
    test(`${name} inside a field survive a new label`, async () => {
        const { editor, infobox } = await openEditor(`---\ninfobox:\n  title: Ada\n  fields:\n    - Awards:${value}\n---\n`);

        fill(one(editor, 'Field label'), 'Honours');
        tabTo(one(editor, 'Field label'), one(editor, 'Field value'));
        await settle();

        assert.deepEqual(infobox().fields, [{ Honours: kept }]);
    });
}

// ── Known bugs ───────────────────────────────────────────────────

test('a second value in the same entry survives an edit of the first', async () => {
    const { env, editor } = await openEditor('---\ninfobox:\n  title: Ada\n  fields:\n    - Born: 1815\n      Died: 1852\n---\n');

    fill(one(editor, 'Field value'), 'in London');
    await runTimers();

    assert.match(env.note('Ada.md'), /Born: in London/);
    assert.match(env.note('Ada.md'), /Died: 1852/);
});

test('"Save" only writes what was changed in the editor', async () => {
    const { env, editor, infobox } = await openEditor();

    // Meanwhile another device adds a field.
    env.write('Ada.md', env.note('Ada.md').replace('    - Known for', '    - Died: "1852"\n    - Known for'));
    fill(one(editor, 'Title'), 'Ada Lovelace');
    click(one(editor, 'Save infobox'));
    await settle();

    assert.equal(infobox().title, 'Ada Lovelace');
    assert.deepEqual(infobox().fields[2], { Died: '1852' });
});

test('an edit that could not be saved is reported', async () => {
    // Broken YAML: there is no infobox to see, so "Add infobox" is the obvious thing to do.
    const env = await start({ notes: { 'Ada.md': '---\nstatus: "open\n---\nText.\n' }, open: ['Ada.md'] });
    const broken = Promise.reject(new Error('invalid YAML'));
    broken.catch(() => {});
    env.app.fileManager.processFrontMatter = () => broken;

    env.command('add-infobox');
    await settle();
    if (modals.length) {
        fill(one(modals[0].modalEl, 'Subtitle'), 'Mathematician');
        await runTimers().catch(() => {});
    }

    assert.notEqual(notices.length, 0);
});

test('what could not be saved by itself is reported and written by "Save"', async t => {
    t.mock.method(console, 'error', () => {});
    const { env, editor, infobox } = await openEditor();

    env.failWith(new Error('Broken properties'));
    fill(one(editor, 'Subtitle'), 'Mathematician');
    await runTimers();
    click(one(editor, 'Add label'));
    await settle();
    assert.equal(notices.length, 2);

    env.failWith();
    click(one(editor, 'Save infobox'));
    await settle();
    assert.equal(infobox().subtitle, 'Mathematician');
    assert.deepEqual(infobox().fields.at(-1), { 'New label': 'Value' });
});

for (const path of ['Scan.pdf', 'Photo.jpg', 'Board.canvas']) {
    test(`"Add infobox" is not offered for ${path}`, async () => {
        const env = await start({ notes: { 'Ada.md': NOTE }, attachments: [path], open: [path] });
        assert.equal(env.plugin.commands['add-infobox'].checkCallback(true), false);
    });
}

for (const [name, lines, kept] of [
    ['fields written as a mapping', '  fields:\n    Born: 1815\n    Died: 1852\n', ['1815', '1852']],
    ['an empty entry among the images', '  images:\n    -\n    - image: ada.jpg\n', ['ada.jpg']],
    ['fields written as plain text', '  fields: Born 1815\n', ['Born 1815']],
    ['images that are only names', '  images: [ada.jpg, engine.png]\n', ['ada.jpg', 'engine.png']]
]) {
    test(`the editor also opens with ${name} and keeps them`, async () => {
        const env = await start({ notes: { 'Ada.md': `---\ninfobox:\n  title: Ada\n${lines}---\n` }, open: ['Ada.md'] });
        assert.doesNotThrow(() => env.edit());

        click(one(modals[0].modalEl, 'Save infobox'));
        await settle();

        assert.equal(modals.length, 0);
        for (const text of kept) assert.ok(env.note('Ada.md').includes(text), text);
    });
}

test('fields written as a mapping and images that are only names become lists with the first change', async () => {
    const env = await start({
        notes: { 'Ada.md': '---\ninfobox:\n  title: Ada\n  images: [ada.jpg, engine.png]\n  fields:\n    Born: 1815\n    Died: 1852\n---\n' },
        open: ['Ada.md']
    });
    const editor = env.edit();
    fill(byLabel(editor, 'Field value')[1], '1853');
    fill(byLabel(editor, 'Image caption')[0], 'Portrait');
    click(one(editor, 'Save infobox'));
    await settle();

    const { fields, images } = env.properties('Ada.md').infobox;
    assert.deepEqual(fields, [{ Born: 1815 }, { Died: '1853' }]);
    assert.deepEqual(images, [{ image: 'ada.jpg', caption: 'Portrait' }, { image: 'engine.png' }]);
});
