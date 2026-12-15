/* Suggestion card: the popup that opens when a squiggle is clicked. It lives
 * inside the same shadow root as the marks, so page CSS cannot touch it.
 * Everything is built with DOM APIs — no innerHTML, so a word from the page
 * can never be parsed as markup. */

export class SuggestionCard {
  /**
   * @param {ShadowRoot} root
   * @param {{onPick: (word: string) => void, onAdd: () => void,
   *          onIgnore: () => void, onRemove: () => void}} handlers
   */
  constructor(root, handlers) {
    this.root = root;
    this.handlers = handlers;
    this.issue = null;

    this.el = document.createElement('div');
    this.el.className = 'card';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Spell Squid suggestions');

    this.labelEl = document.createElement('span');
    this.labelEl.className = 'label';
    this.wordEl = document.createElement('span');
    this.wordEl.className = 'word';

    const head = document.createElement('div');
    head.className = 'head';
    head.append(this.labelEl, this.wordEl);

    this.rowsEl = document.createElement('div');
    this.rowsEl.className = 'rows';

    this.actionsEl = document.createElement('div');
    this.actionsEl.className = 'actions';

    this.el.append(head, this.rowsEl, this.actionsEl);
    this.root.appendChild(this.el);

    // Keep the caret in the editor: a mousedown must not move focus.
    this.el.addEventListener('mousedown', (event) => event.preventDefault());
    this.el.addEventListener('click', (event) => this.#onClick(event));
    this.el.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.hide();
    });
  }

  get visible() {
    return !this.el.hidden;
  }

  #onClick(event) {
    const row = event.target.closest('[data-word]');
    if (row) {
      this.handlers.onPick(row.dataset.word);
      return;
    }
    const action = event.target.closest('[data-action]');
    if (!action) return;
    const { action: name } = action.dataset;
    if (name === 'add') this.handlers.onAdd();
    else if (name === 'ignore') this.handlers.onIgnore();
    else if (name === 'remove') this.handlers.onRemove();
  }

  /**
   * @param {{issue: object, anchor: {left: number, top: number, width: number, height: number}}} params
   */
  show({ issue, anchor }) {
    this.issue = issue;
    const repeated = issue.kind === 'repeated';
    const LABELS = {
      repeated: 'Repeated word',
      unknown: 'Not in dictionary',
      context: 'Wrong word?',
      capitalisation: 'Capitalisation',
      article: 'Article',
    };
    this.labelEl.textContent = LABELS[issue.kind]
      ?? (issue.auForm ? 'American spelling' : 'Spelling');
    this.wordEl.textContent = issue.word;
    this.wordEl.title = issue.word;

    this.rowsEl.textContent = '';
    const suggestions = (issue.suggestions ?? []).slice(0, 5);
    for (const word of suggestions) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'row';
      row.dataset.word = word;

      const text = document.createElement('span');
      text.className = 'row-word';
      text.textContent = word;
      row.appendChild(text);

      if (!repeated && issue.auForm && word.toLowerCase() === issue.auForm.toLowerCase()) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'AU';
        row.appendChild(tag);
      }
      this.rowsEl.appendChild(row);
    }
    this.rowsEl.hidden = suggestions.length === 0;

    this.actionsEl.textContent = '';
    if (repeated) {
      this.actionsEl.append(this.#action('remove', 'Remove word', false), this.#action('ignore', 'Ignore', true));
    } else {
      this.actionsEl.append(this.#action('add', 'Add to dictionary', false), this.#action('ignore', 'Ignore', true));
    }

    this.el.hidden = false;
    this.#position(anchor);
  }

  #action(name, text, ghost) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = ghost ? 'action ghost' : 'action';
    button.dataset.action = name;
    button.textContent = text;
    return button;
  }

  /** Move an open card when the word it points at has moved. */
  reposition(anchor) {
    if (this.el.hidden) return;
    this.#position(anchor);
  }

  #position(anchor) {
    const margin = 8;
    const width = this.el.offsetWidth || 300;
    const height = this.el.offsetHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;

    let left = anchor.left;
    if (left + width > viewportWidth - margin) left = viewportWidth - width - margin;
    if (left < margin) left = margin;

    let top = anchor.top + anchor.height + 6;
    if (top + height > viewportHeight - margin) {
      const above = anchor.top - height - 6;
      top = above > margin ? above : Math.max(margin, viewportHeight - height - margin);
    }

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  hide() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.issue = null;
  }
}