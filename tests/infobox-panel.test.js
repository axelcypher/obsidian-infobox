// The panel next to the note: what it shows, when it follows the note, and what it leaves behind.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { start, settle, nextFrame, runTimers, menus, modals, byLabel, send, click, fill } = require('./helpers');

const note = (...lines) => `---\ninfobox:\n${lines.map(line => `  ${line}\n`).join('')}---\nText.\n`;
const texts = (panel, selector) => panel.querySelectorAll(selector).map(element => element.textContent);

test('shows the details, the sections and the fields in the order of the note', async () => {
    const env = await start({
        notes: {
            'Ada.md': note('supertitle: "[[Engineers]]"', 'title: Ada', 'subtitle: "wrote [[Notes|the notes]]"', 'fields:',
                '  - Born: 1815', '  - section: Work', '  - Known for: "[[Notes]] and more"', '  - Died: 1852')
        },
        open: ['Ada.md']
    });
    const card = env.panel().querySelector('.infobox');

    assert.deepEqual(card.childNodes.map(element => element.textContent),
        ['Engineers', 'Ada', 'wrote the notes', 'Born1815', 'Work', 'Known forNotes and more', 'Died1852']);
    assert.deepEqual(card.querySelectorAll('a').map(link => link.getAttribute('data-href')), ['Engineers', 'Notes', 'Notes']);
});

test('every open note shows its own infobox, other tabs and plain notes stay as they are', async t => {
    const log = t.mock.method(console, 'error', () => {});
    const env = await start({
        notes: { 'Ada.md': note('title: Ada'), 'Plain.md': '---\nstatus: open\n---\n', 'Grace.md': note('title: Grace') },
        open: ['Ada.md', 'Plain.md', 'Grace.md']
    });
    env.app.workspace.leaves.push({ view: { getViewType: () => 'pdf', get containerEl() { throw new Error('not a note'); } } }, {});
    env.fire('layout-change');
    await nextFrame();

    assert.deepEqual(env.views.map(view => env.panel(view)?.textContent), ['Ada', undefined, 'Grace']);
    assert.deepEqual(env.views.map(view => view.containerEl.classList.contains('has-infobox')), [true, false, true]);
    assert.equal(log.mock.callCount(), 0);
});

test('follows the note, and goes away with the infobox', async () => {
    const env = await start({ notes: { 'Ada.md': note('title: Ada') }, open: ['Ada.md'] });

    env.write('Ada.md', note('title: Ada King'));
    env.write('Ada.md', note('title: Ada Lovelace'));
    env.fire('layout-change');
    await nextFrame();
    assert.deepEqual(texts(env.views[0].containerEl, '.infobox-panel'), ['Ada Lovelace']);

    env.command('remove-infobox');
    await settle();
    await nextFrame();
    assert.equal(env.panel(), null);
    assert.equal(document.querySelectorAll('.has-infobox, .infobox-readable-host').length, 0);
});

test('one infobox that cannot be shown does not stop the others', async t => {
    const env = await start({
        notes: { 'Ada.md': note('title: Ada'), 'Grace.md': note('title: Grace') }, open: ['Ada.md', 'Grace.md']
    });
    const log = t.mock.method(console, 'error', () => {});
    env.views[0].getMode = () => { throw new Error('closed'); };
    env.write('Grace.md', note('title: Grace Hopper'));
    await nextFrame();

    assert.equal(env.panel(env.views[1]).textContent, 'Grace Hopper');
    assert.equal(log.mock.callCount(), 1);
});

test('switching the plugin off removes everything, also what was about to be drawn', async () => {
    const env = await start({ notes: { 'Ada.md': note('title: Ada') }, open: ['Ada.md'] });

    env.write('Ada.md', note('title: Ada Lovelace'));
    env.plugin.onunload();
    await nextFrame();

    assert.equal(document.querySelectorAll('.infobox-panel, .has-infobox, .infobox-readable-host').length, 0);
});

test('the pencil edits a copy: what was not saved is not shown', async () => {
    const env = await start({ notes: { 'Ada.md': note('title: Ada', 'fields:', '  - Born: 1815') }, open: ['Ada.md'] });
    const editor = env.edit();

    fill(byLabel(editor, 'Title')[0], 'Ada Lovelace');
    fill(byLabel(editor, 'Field value')[0], '1816');
    env.fire('css-change');
    await nextFrame();
    assert.equal(env.panel().textContent, 'AdaBorn1815');

    await runTimers();
    await nextFrame();
    assert.equal(env.panel().textContent, 'Ada LovelaceBorn1816');
});

// ── Images ───────────────────────────────────────────────────────

const GALLERY = note('title: Ada', 'images:',
    '  - { image: "[[Pictures/ada.jpg|300]]", caption: "Painted by [[Alfred]]" }',
    '  - { label: Empty }',
    '  - { label: Engine, image: "![[engine.png]]" }',
    '  - { label: Web, image: "https://example.test/a.png" }',
    '  - { label: Gone, image: missing.png, caption: Lost }');
const openGallery = () => start({
    notes: { 'Ada.md': GALLERY, 'Other.md': 'Text.' }, attachments: ['Pictures/ada.jpg', 'engine.png'], open: ['Ada.md']
});
const image = env => {
    const caption = env.panel().querySelector('.infobox-caption');
    const img = env.panel().querySelector('img');
    return [img.getAttribute('src'), img.alt, caption.classList.contains('is-hidden') ? null : caption.textContent,
        texts(env.panel(), '.is-active').join()];
};

test('the gallery shows one image after another, each with its own caption', async () => {
    const env = await openGallery();
    const tabs = env.panel().querySelectorAll('.infobox-image-tab');

    assert.deepEqual(tabs.map(tab => tab.textContent), ['Image 1', 'Engine', 'Web', 'Gone']);
    assert.deepEqual(image(env), ['app://vault/Pictures/ada.jpg', 'Painted by [[Alfred]]', 'Painted by Alfred', 'Image 1']);

    for (const [tab, expected] of [
        [1, ['app://vault/engine.png', 'Engine', null, 'Engine']],
        [2, ['https://example.test/a.png', 'Web', null, 'Web']],
        [3, [null, 'Lost', 'Lost', 'Gone']],
        [0, ['app://vault/Pictures/ada.jpg', 'Painted by [[Alfred]]', 'Painted by Alfred', 'Image 1']]
    ]) {
        click(tabs[tab]);
        await settle();
        assert.deepEqual(image(env), expected);
    }
});

test('a single image has no tabs, a list wins over it', async () => {
    const env = await start({
        notes: {
            'Ada.md': note('title: Ada', 'image: ada.jpg', 'caption: Portrait'),
            'Grace.md': note('title: Grace', 'image: ada.jpg', 'images: [{ image: grace.jpg }]')
        },
        attachments: ['ada.jpg', 'grace.jpg'],
        open: ['Ada.md', 'Grace.md']
    });

    assert.deepEqual(image(env), ['app://vault/ada.jpg', 'Portrait', 'Portrait', '']);
    const other = env.panel(env.views[1]);
    assert.equal(other.querySelector('img').src, 'app://vault/grace.jpg');
    assert.equal(other.querySelector('.infobox-image-tabs'), null);
});

// ── Tags ─────────────────────────────────────────────────────────

test('shows the tags of the infobox, otherwise those of the note', async () => {
    const env = await start({
        notes: {
            'Own.md': `---\ntags: [note]\ninfobox:\n  title: A\n  tags: "#maths, Science science"\n---\n#inline\n`,
            'Note.md': `---\ntags: [note, Inline]\ninfobox:\n  title: B\n---\n#inline and #other\n`,
            'None.md': `---\ntags: [note]\ninfobox:\n  title: C\n  tags: []\n---\n#inline\n`,
            'Hidden.md': `---\ntags: [note]\ninfobox:\n  title: D\n  tags: [maths]\n  showTags: false\n---\n`
        },
        open: ['Own.md', 'Note.md', 'None.md', 'Hidden.md']
    });

    assert.deepEqual(env.views.map(view => texts(env.panel(view), '.infobox-tag')),
        [['#maths', '#Science'], ['#note', '#Inline', '#other'], [], []]);
});

test('a click on a tag searches for it, once', async () => {
    const env = await start({ notes: { 'Ada.md': note('title: Ada', 'tags: [maths/notes]') }, open: ['Ada.md'] });
    click(env.panel().querySelector('.infobox-tag'));
    assert.deepEqual(env.searched, ['tag:#maths/notes']);
});

// ── Links ────────────────────────────────────────────────────────

const LINKS = [
    ['click', env => env.opened[0]?.[0], {}],
    ['auxclick', env => env.opened[0]?.[0], { button: 1 }],
    ['mouseover', env => env.hovered[0]?.[1].linktext, {}],
    ['contextmenu', env => { menus[0]?.items[0].run(); return env.opened[0]?.[0]; }, {}]
];

test('the menu of a link opens the note where it says', async () => {
    const env = await start({ notes: { 'Ada.md': note('title: "[[Notes]]"') }, open: ['Ada.md'] });

    assert.equal(send(env.panel().querySelector('a'), 'contextmenu').defaultPrevented, true);
    assert.deepEqual(menus[0].items.map(item => item.title),
        ['Open in new tab', 'Open to the right', 'Open in new window']);
    menus[0].items.forEach(item => item.run());
    assert.deepEqual(env.opened, [['Notes', 'Ada.md', 'tab'], ['Notes', 'Ada.md', 'split'], ['Notes', 'Ada.md', 'window']]);
});

for (const [name, details] of LINKS.map(([name, , details]) => [name, details])) {
    test(`web links and everything beside the links are left to the browser on ${name}`, async () => {
        const env = await start({
            notes: { 'Ada.md': note('title: "[Web](https://example.test) and [App](zotero://select/1)"') }, open: ['Ada.md']
        });
        const title = env.panel().querySelector('.infobox-title');
        for (const element of [title, ...title.querySelectorAll('a')]) {
            assert.equal(send(element, name, details).defaultPrevented, false);
        }
        assert.deepEqual([env.opened, env.hovered, menus], [[], [], []]);
    });
}

test('the right mouse button does not open a tab', async () => {
    const env = await start({ notes: { 'Ada.md': note('title: "[[Notes]]"') }, open: ['Ada.md'] });
    send(env.panel().querySelector('a'), 'auxclick', { button: 2 });
    assert.deepEqual(env.opened, []);
});

// ── Known bugs ───────────────────────────────────────────────────

for (const [name, target, details] of LINKS) {
    test(`a note with % in its name is reached on ${name}`, {
        todo: 'BUG IB-12: the name is decoded like a web address, which fails'
    }, async () => {
        const env = await start({ notes: { 'Ada.md': note('title: "[[100% wool]]"') }, open: ['Ada.md'] });
        send(env.panel().querySelector('a'), name, details);
        assert.equal(target(env), '100% wool');
    });
}

test('the chosen image stays when another note changes', {
    todo: 'BUG IB-13: every change in the vault builds all panels again, with the first image'
}, async () => {
    const env = await openGallery();
    click(env.panel().querySelectorAll('.infobox-image-tab')[1]);

    env.write('Other.md', 'More text.');
    await nextFrame();

    assert.equal(image(env)[0], 'app://vault/engine.png');
});

test('all kinds of images that Obsidian shows can be chosen', {
    todo: 'BUG IB-14: avif is missing'
}, async () => {
    const files = ['a.AVIF', 'b.bmp', 'c.gif', 'd.jpeg', 'e.JPG', 'f.png', 'g.svg', 'h.webp'];
    const env = await start({ notes: { 'Ada.md': note('title: Ada', 'image: a.png') }, attachments: files, open: ['Ada.md'] });
    click(byLabel(env.edit(), 'Browse vault images')[0]);
    assert.deepEqual(modals.at(-1).getItems().map(file => file.path), files);
});
