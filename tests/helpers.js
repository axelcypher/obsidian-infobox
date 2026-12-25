// A vault, a page and the parts of Obsidian that the plugin uses, all in memory.
// Nothing happens by itself: autosaves run with `runTimers()`, refreshes with `nextFrame()`.
const Module = require('node:module');
const yaml = require('js-yaml');

// ── Page ─────────────────────────────────────────────────────────

class FakeNode {
    childNodes = [];
    parentNode = null;
    listeners = {};

    get firstChild() { return this.childNodes[0] ?? null; }
    get isConnected() { return this === document.body || Boolean(this.parentNode?.isConnected); }
    get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
    set textContent(text) {
        this.empty();
        if (text != null && text !== '') this.appendChild(new TextNode(text));
    }

    appendChild(node) {
        node.remove();
        node.parentNode = this;
        this.childNodes.push(node);
        return node;
    }
    remove() {
        if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(node => node !== this);
        this.parentNode = null;
    }
    empty() { [...this.childNodes].forEach(node => node.remove()); }

    addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
    removeEventListener(type, listener) {
        this.listeners[type] = (this.listeners[type] ?? []).filter(other => other !== listener);
    }
    dispatchEvent(event) {
        Object.defineProperty(event, 'target', { value: this });
        for (let node = this; node && !event.cancelBubble; node = event.bubbles ? node.parentNode : null) {
            for (const listener of node.listeners[event.type] ?? []) listener.call(node, event);
        }
        return !event.defaultPrevented;
    }
}

class TextNode extends FakeNode {
    nodeName = '#text';
    constructor(text) { super(); this.text = String(text); }
    get textContent() { return this.text; }
}

class FakeElement extends FakeNode {
    attributes = new Map();
    style = {};
    disabled = false;
    checked = false;
    selectionStart = 0;
    selectionEnd = 0;
    #value = '';

    constructor(tag) { super(); this.tagName = this.nodeName = tag.toUpperCase(); }

    get value() { return this.#value; }
    set value(value) {
        this.#value = String(value);
        this.setSelectionRange(this.#value.length, this.#value.length);
    }
    setSelectionRange(start, end) { Object.assign(this, { selectionStart: start, selectionEnd: end }); }

    get type() { return this.getAttribute('type') ?? (this.tagName === 'TEXTAREA' ? 'textarea' : 'text'); }
    get id() { return this.getAttribute('id') ?? ''; }
    set id(id) { this.setAttribute('id', id); }
    get src() { return this.getAttribute('src') ?? ''; }
    set src(src) { this.setAttribute('src', src); }

    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    setAttr(name, value) { this.setAttribute(name, value); }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) { this.attributes.delete(name); }

    get classes() { return (this.getAttribute('class') ?? '').split(' ').filter(Boolean); }
    get classList() {
        const contains = name => this.classes.includes(name);
        const toggle = (name, on = !contains(name)) => {
            this.setAttribute('class', [...this.classes.filter(other => other !== name), on && name].filter(Boolean).join(' '));
        };
        return { contains, toggle, add: name => toggle(name, true), remove: name => toggle(name, false) };
    }
    addClass(name) { this.classList.add(name); }

    createEl(tag, { cls, text, attr, type, value } = {}) {
        const element = new FakeElement(tag);
        if (cls) element.setAttribute('class', cls);
        if (text != null) element.textContent = text;
        for (const [name, content] of Object.entries({ ...attr, type: type ?? attr?.type })) {
            if (content != null) element.setAttribute(name, content);
        }
        if (value != null) element.value = value;
        return this.appendChild(element);
    }
    createDiv(options) { return this.createEl('div', options); }
    createSpan(options) { return this.createEl('span', options); }

    // Selectors for one element each (tag, class, id, attribute), separated by commas.
    matches(selector) {
        return selector.split(',').map(part => part.trim()).some(part => {
            const conditions = part.match(/^[\w-]+|[.#][\w-]+|\[[\w-]+(?:="[^"]*")?\]/g) ?? [];
            if (conditions.join('') !== part) throw new Error(`Selector missing in this stand-in: ${part}`);
            return conditions.every(condition => {
                if (condition.startsWith('.')) return this.classes.includes(condition.slice(1));
                if (condition.startsWith('#')) return this.id === condition.slice(1);
                if (!condition.startsWith('[')) return this.tagName === condition.toUpperCase();
                const [name, value] = condition.slice(1, -1).split(/=(.*)/);
                return this.hasAttribute(name) && (value === undefined || value === `"${this.getAttribute(name)}"`);
            });
        });
    }
    closest(selector) {
        for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node;
        return null;
    }
    querySelectorAll(selector) { return descendants(this).filter(element => element.matches(selector)); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

    focus() {
        if (document.activeElement === this) return;
        document.focused = this;
        this.dispatchEvent(new Event('focus'));
    }
    getBoundingClientRect() { return { left: 0, top: 0, bottom: 0 }; }
}

function descendants(element) {
    return element.childNodes.flatMap(node => node instanceof FakeElement ? [node, ...descendants(node)] : []);
}

function createDocument() {
    const body = new FakeElement('body');
    return {
        body,
        focused: null,
        // Like a browser: the focus is gone once its element leaves the page.
        get activeElement() { return this.focused?.isConnected ? this.focused : body; },
        createTextNode: text => new TextNode(text),
        querySelectorAll: selector => body.querySelectorAll(selector),
        execCommand(command, _ui, text = '') {
            const input = this.activeElement;
            if (input === body) return false;
            const { selectionStart: start, selectionEnd: end, value } = input;
            input.value = value.slice(0, start) + text + value.slice(end);
            input.setSelectionRange(start + text.length, start + text.length);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        }
    };
}

// ── Obsidian ─────────────────────────────────────────────────────

const timers = new Set();
const frames = new Map();
const notices = [];
const menus = [];
const modals = [];

class Modal {
    constructor(app) {
        this.app = app;
        this.modalEl = new FakeElement('div');
        this.contentEl = this.modalEl.createDiv();
    }
    setTitle() {}
    open() {
        document.body.appendChild(this.modalEl);
        modals.push(this);
        this.onOpen?.();
    }
    close() {
        this.modalEl.remove();
        modals.splice(modals.indexOf(this), 1);
        this.onClose?.();
    }
}

class Menu {
    items = [];
    addItem(build) {
        const item = {
            setTitle: title => Object.assign(item, { title }),
            setIcon: () => item,
            onClick: run => Object.assign(item, { run })
        };
        this.items.push(item);
        build(item);
    }
    showAtMouseEvent() { menus.push(this); }
}

// Enough Markdown for infoboxes: links and the footnote markup that the plugin writes.
async function renderMarkdown(_app, markdown, element) {
    const paragraph = element.createEl('p');
    const pattern = /<a ([^>]*)>([^<]*)<\/a>|!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\(([^)]+)\)/g;
    let end = 0;
    for (const match of markdown.replace(/<\/?sup[^>]*>/g, '').matchAll(pattern)) {
        paragraph.appendChild(new TextNode(markdown.replace(/<\/?sup[^>]*>/g, '').slice(end, match.index)));
        end = match.index + match[0].length;
        if (match[1]) {
            const attr = Object.fromEntries([...match[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(m => [m[1], m[2] ?? '']));
            paragraph.createEl('a', { text: match[2], attr });
            continue;
        }
        const target = match[3] ?? match[6];
        const external = /^\w+:/.test(target);
        paragraph.createEl('a', {
            cls: external ? 'external-link' : 'internal-link',
            text: match[4] ?? match[5] ?? target,
            attr: external ? { href: target } : { href: target, 'data-href': target }
        });
    }
    paragraph.appendChild(new TextNode(markdown.replace(/<\/?sup[^>]*>/g, '').slice(end)));
}

const obsidian = {
    Modal,
    FuzzySuggestModal: class extends Modal {},
    Menu,
    MarkdownRenderer: { render: renderMarkdown },
    Notice: class { constructor(text) { notices.push(text); } },
    Keymap: { isModEvent: event => Boolean(event.ctrlKey || event.metaKey) },
    parseYaml: text => yaml.load(text, { schema: yaml.CORE_SCHEMA }),
    setIcon() {},
    Plugin: class {
        commands = {};
        constructor(app) { this.app = app; }
        registerEvent() {}
        addCommand(command) { this.commands[command.id] = command; }
    },
    debounce(save) {
        let latest;
        const run = () => save(...latest);
        const debounced = (...args) => { latest = args; timers.add(run); };
        debounced.cancel = () => timers.delete(run);
        return debounced;
    }
};

const originalLoad = Module._load;
Module._load = (request, ...rest) => request === 'obsidian' ? obsidian : originalLoad(request, ...rest);
const InfoboxPlugin = require('../main.js');
Module._load = originalLoad;

// ── Vault ────────────────────────────────────────────────────────

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n?---(?:\r?\n|$)/;

function createFile(path) {
    const name = path.split('/').pop();
    const dot = name.lastIndexOf('.');
    return { path, name, basename: name.slice(0, dot), extension: name.slice(dot + 1) };
}

/**
 * Starts the plugin in a vault with `notes` (path and text) and `attachments` (paths). `open` lists the notes
 * shown side by side, the first one is active.
 */
async function start({ notes = {}, attachments = [], open = [], mode = 'preview' } = {}) {
    [timers, frames].forEach(waiting => waiting.clear());
    [notices, menus, modals].forEach(list => { list.length = 0; });
    globalThis.document = createDocument();
    globalThis.window = { innerWidth: 800, innerHeight: 600 };
    globalThis.createDiv = options => {
        const element = new FakeElement('div').createDiv(options);
        element.remove();
        return element;
    };
    globalThis.requestAnimationFrame = run => { frames.set(frames.size + 1, run); return frames.size; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);

    const texts = new Map(Object.entries(notes));
    const files = [...texts.keys(), ...attachments].map(createFile);
    const fileOf = path => files.find(file => file.path === path);
    const cache = new Map();
    const events = {};
    const on = (name, run) => (events[name] ??= []).push(run);
    const opened = [];
    const hovered = [];
    const searched = [];
    let failure = null;

    const read = path => {
        const match = FRONTMATTER.exec(texts.get(path));
        return match ? obsidian.parseYaml(match[1]) ?? {} : {};
    };
    const index = path => {
        const tags = [...texts.get(path).replace(FRONTMATTER, '').matchAll(/#[\w-]+/g)].map(([tag]) => ({ tag }));
        // Obsidian has no properties for a note whose YAML is broken.
        try { cache.set(path, { frontmatter: FRONTMATTER.test(texts.get(path)) ? read(path) : undefined, tags }); }
        catch { cache.set(path, { tags }); }
    };
    // Somebody writes the note: the plugin, the editor behind it, another device.
    const write = (path, text) => {
        texts.set(path, text);
        index(path);
        for (const run of events.changed ?? []) run(fileOf(path));
    };

    const app = {
        vault: {
            getFiles: () => files,
            getMarkdownFiles: () => files.filter(file => file.extension === 'md'),
            getResourcePath: file => `app://vault/${file.path}`,
            cachedRead: async file => texts.get(file.path),
            process: async (file, change) => write(file.path, change(texts.get(file.path)))
        },
        fileManager: {
            async processFrontMatter(file, change) {
                if (failure) throw failure;
                const properties = read(file.path);
                change(properties);
                const block = Object.keys(properties).length
                    ? `---\n${yaml.dump(properties, { schema: yaml.CORE_SCHEMA, lineWidth: -1 })}---\n` : '';
                write(file.path, block + texts.get(file.path).replace(FRONTMATTER, ''));
            }
        },
        metadataCache: {
            on,
            getFileCache: file => cache.get(file.path) ?? null,
            getFirstLinkpathDest: link => files.find(file => [file.path, file.name, file.basename].includes(link)) ?? null
        },
        workspace: {
            on,
            onLayoutReady: run => run(),
            getActiveFile: () => app.workspace.active ?? null,
            iterateAllLeaves: run => app.workspace.leaves.forEach(run),
            openLinkText: (...args) => opened.push(args),
            trigger: (name, details) => hovered.push([name, details])
        },
        internalPlugins: {
            getPluginById: () => ({ instance: { openGlobalSearch: query => searched.push(query) } })
        }
    };

    const views = open.map(path => {
        const containerEl = document.body.createDiv();
        containerEl.createDiv({ cls: 'markdown-source-view is-readable-line-width' }).createDiv({ cls: 'cm-sizer' });
        containerEl.createDiv({ cls: 'markdown-preview-view is-readable-line-width' })
            .createDiv({ cls: 'markdown-preview-sizer' });
        return {
            containerEl,
            file: fileOf(path),
            getViewType: () => 'markdown',
            getMode: () => mode,
            editor: { getValue: () => texts.get(path) }
        };
    });
    app.workspace.leaves = views.map(view => ({ view }));
    app.workspace.active = fileOf(open[0]);

    [...texts.keys()].forEach(index);
    const plugin = new InfoboxPlugin(app);
    await plugin.onload();
    await nextFrame();

    return {
        app, plugin, views, write, opened, hovered, searched,
        note: path => texts.get(path),
        body: path => texts.get(path).replace(FRONTMATTER, ''),
        properties: read,
        infobox: path => read(path).infobox,
        /** Obsidian has not read the note yet, like right after the start. */
        forget: path => cache.delete(path),
        /** Writing properties fails with this error until it is called without one. */
        failWith: error => { failure = error ?? null; },
        fire: name => events[name].forEach(run => run()),
        panel: (view = views[0]) => view.containerEl.querySelector('.infobox-panel'),
        /** Runs a command of the plugin like the palette does. Returns false when it is not offered. */
        command(id) {
            const { checkCallback } = plugin.commands[id];
            return Boolean(checkCallback(true)) && (checkCallback(false), true);
        },
        /** Opens the editor with the pencil on the panel. */
        edit(view = views[0]) {
            click(view.containerEl.querySelector('.infobox-edit-button'));
            return modals.at(-1).modalEl;
        }
    };
}

// ── What a person does ───────────────────────────────────────────

/** Lets everything finish that is already under way. */
const settle = () => new Promise(resolve => setImmediate(resolve));

async function runTimers() {
    const due = [...timers];
    timers.clear();
    await Promise.all(due.map(run => run()));
}

async function nextFrame() {
    const due = [...frames.values()];
    frames.clear();
    due.forEach(run => run());
    await settle();
}

const byLabel = (root, label) => descendants(root).filter(element => element.getAttribute('aria-label') === label);

function send(element, type, details = {}) {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), details);
    element.dispatchEvent(event);
    return event;
}

function click(element, details) {
    return element.disabled ? null : send(element, 'click', details);
}

/** Puts `text` into a field at once, like pasting over everything in it. */
function fill(input, text) {
    input.focus();
    input.value = text;
    send(input, 'input');
}

/** Presses one key after another in a field, with everything the plugin adds to it. */
function type(input, text, details) {
    input.focus();
    for (const key of Array.isArray(text) ? text : [...text]) {
        if (send(input, 'keydown', { key, ...details }).defaultPrevented) continue;
        if (key === 'Backspace') {
            if (input.selectionStart === input.selectionEnd) input.selectionStart = Math.max(0, input.selectionStart - 1);
            document.execCommand('delete');
        } else if (key.length === 1) {
            document.execCommand('insertText', false, key);
        }
    }
}

/** Leaves a field whose text was changed, the way the Tab key does. */
function tabTo(from, to) {
    send(from, 'change');
    to.focus();
}

function drag(element, target) {
    const dataTransfer = { setData() {} };
    const started = !send(element, 'dragstart', { dataTransfer }).defaultPrevented;
    if (started) {
        send(target, 'dragover', { dataTransfer });
        send(target, 'drop', { dataTransfer });
        send(element, 'dragend', { dataTransfer });
    }
    return started;
}

module.exports = {
    InfoboxPlugin, obsidian, timers, notices, menus, modals,
    start, settle, runTimers, nextFrame, byLabel, send, click, fill, type, tabTo, drag
};
