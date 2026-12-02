type Config = Record<string, unknown>;

const dropdownInstances = new WeakMap<Element, Dropdown>();
const collapseInstances = new WeakMap<Element, Collapse>();
const modalInstances = new WeakMap<Element, Modal>();

function dispatchUiCoreEvent(
  element: Element | null | undefined,
  type: string,
  detail: Record<string, unknown> = {},
  legacyType: string | null = null,
): boolean {
  if (!element) return true;
  const event = new CustomEvent(type, {
    bubbles: true,
    cancelable: true,
    detail,
  });
  const accepted = element.dispatchEvent(event);
  if (legacyType && legacyType !== type) {
    const legacyEvent = new CustomEvent(legacyType, {
      bubbles: true,
      cancelable: true,
      detail,
    });
    element.dispatchEvent(legacyEvent);
  }
  return accepted;
}

function getUiCoreToggleValue(element: Element | null | undefined): string | null {
  if (!element) return null;
  return element.getAttribute('data-ui-core-toggle') || element.getAttribute('data-bs-toggle');
}

function resolveDropdownMenu(toggle: Element | null | undefined): Element | null {
  if (!toggle) return null;
  const explicitId = toggle.getAttribute('aria-controls');
  if (explicitId) {
    const byId = document.getElementById(explicitId);
    if (byId) return byId;
  }
  const dropdownRoot = toggle.closest('.dropdown, .dropup, .dropup-center, .dropup-start, .dropup-end');
  if (dropdownRoot) {
    const nested = dropdownRoot.querySelector('.dropdown-menu');
    if (nested) return nested;
  }
  let sibling = toggle.nextElementSibling;
  while (sibling) {
    if (sibling.classList?.contains('dropdown-menu')) {
      return sibling;
    }
    sibling = sibling.nextElementSibling;
  }
  return toggle.parentElement?.querySelector?.('.dropdown-menu') || null;
}

class Dropdown {
  static activeInstance: Dropdown | null = null;
  static globalHandlersBound = false;

  declare toggleElement: HTMLElement;
  declare menuElement: Element | null;
  declare rootElement: Element | null;
  declare config: Config;
  declare _boundClick: (event: Event) => void;
  declare _boundKeydown: (event: KeyboardEvent) => void;
  declare _boundMenuClick: (event: Event) => void;

  static getInstance(element: Element): Dropdown | null {
    return dropdownInstances.get(element) || null;
  }

  static getOrCreateInstance(element: HTMLElement, config: Config = {}): Dropdown {
    return Dropdown.getInstance(element) || new Dropdown(element, config);
  }

  static bindGlobalHandlers() {
    if (Dropdown.globalHandlersBound || typeof document === 'undefined') {
      return;
    }
    Dropdown.globalHandlersBound = true;

    document.addEventListener('pointerdown', (event) => {
      const instance = Dropdown.activeInstance;
      if (!instance) return;
      const target = event.target as Node | null;
      if (instance.toggleElement.contains(target) || instance.menuElement?.contains(target)) {
        return;
      }
      instance.hide();
    }, true);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        Dropdown.activeInstance?.hide();
      }
    }, true);
  }

  constructor(toggleElement: HTMLElement, config: Config = {}) {
    if (!toggleElement) {
      throw new Error('Dropdown requires a toggle element.');
    }
    const existing = Dropdown.getInstance(toggleElement);
    if (existing) {
      return existing;
    }

    this.toggleElement = toggleElement;
    this.menuElement = resolveDropdownMenu(toggleElement);
    this.rootElement =
      toggleElement.closest('.dropdown, .dropup, .dropup-center, .dropup-start, .dropup-end')
      || toggleElement.parentElement;
    this.config = config;
    this._boundClick = this._handleToggleClick.bind(this);
    this._boundKeydown = this._handleToggleKeydown.bind(this);
    this._boundMenuClick = this._handleMenuClick.bind(this);

    this.toggleElement.addEventListener('click', this._boundClick);
    this.toggleElement.addEventListener('keydown', this._boundKeydown);
    this.menuElement?.addEventListener('click', this._boundMenuClick);

    dropdownInstances.set(toggleElement, this);
    Dropdown.bindGlobalHandlers();
  }

  _handleToggleClick(event: Event): void {
    if (event.defaultPrevented) {
      return;
    }
    if (getUiCoreToggleValue(this.toggleElement) !== 'dropdown') {
      return;
    }
    event.preventDefault();
    this.toggle();
  }

  _handleToggleKeydown(event: KeyboardEvent): void {
    if (getUiCoreToggleValue(this.toggleElement) !== 'dropdown') {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.toggle();
    } else if (event.key === 'Escape') {
      this.hide();
    }
  }

  _handleMenuClick(event: Event): void {
    const item = (event.target as Element | null)?.closest?.('.dropdown-item');
    if (!item || !this.menuElement?.contains(item)) {
      return;
    }
    requestAnimationFrame(() => {
      this.hide();
    });
  }

  show() {
    if (getUiCoreToggleValue(this.toggleElement) !== 'dropdown') {
      return;
    }
    if (!this.menuElement || this.menuElement.classList.contains('show')) {
      return;
    }
    if (
      !dispatchUiCoreEvent(
        this.toggleElement,
        'show.ui-core.dropdown',
        { relatedTarget: this.menuElement },
        'show.bs.dropdown',
      )
    ) {
      return;
    }
    if (Dropdown.activeInstance && Dropdown.activeInstance !== this) {
      Dropdown.activeInstance.hide();
    }
    this.menuElement.classList.add('show');
    this.toggleElement.classList.add('show');
    this.rootElement?.classList?.add?.('show');
    this.toggleElement.setAttribute('aria-expanded', 'true');
    Dropdown.activeInstance = this;
    dispatchUiCoreEvent(
      this.toggleElement,
      'shown.ui-core.dropdown',
      { relatedTarget: this.menuElement },
      'shown.bs.dropdown',
    );
  }

  hide() {
    if (!this.menuElement || !this.menuElement.classList.contains('show')) {
      return;
    }
    if (
      !dispatchUiCoreEvent(
        this.toggleElement,
        'hide.ui-core.dropdown',
        { relatedTarget: this.menuElement },
        'hide.bs.dropdown',
      )
    ) {
      return;
    }
    this.menuElement.classList.remove('show');
    this.toggleElement.classList.remove('show');
    this.rootElement?.classList?.remove?.('show');
    this.toggleElement.setAttribute('aria-expanded', 'false');
    if (Dropdown.activeInstance === this) {
      Dropdown.activeInstance = null;
    }
    dispatchUiCoreEvent(
      this.toggleElement,
      'hidden.ui-core.dropdown',
      { relatedTarget: this.menuElement },
      'hidden.bs.dropdown',
    );
  }

  toggle() {
    if (this.menuElement?.classList.contains('show')) {
      this.hide();
      return;
    }
    this.show();
  }

  dispose() {
    this.hide();
    this.toggleElement.removeEventListener('click', this._boundClick);
    this.toggleElement.removeEventListener('keydown', this._boundKeydown);
    this.menuElement?.removeEventListener('click', this._boundMenuClick);
    dropdownInstances.delete(this.toggleElement);
  }
}

class Collapse {
  declare element: HTMLElement;
  declare config: Config;

  static getInstance(element: Element): Collapse | null {
    return collapseInstances.get(element) || null;
  }

  static getOrCreateInstance(element: HTMLElement, config: Config = {}): Collapse {
    return Collapse.getInstance(element) || new Collapse(element, config);
  }

  constructor(element: HTMLElement, config: Config = {}) {
    if (!element) {
      throw new Error('Collapse requires an element.');
    }
    const existing = Collapse.getInstance(element);
    if (existing) {
      return existing;
    }
    this.element = element;
    this.config = config;
    collapseInstances.set(element, this);
  }

  show() {
    if (this.element.classList.contains('show')) return;
    if (!dispatchUiCoreEvent(this.element, 'show.ui-core.collapse', {}, 'show.bs.collapse')) return;
    this.element.classList.add('show');
    this.element.setAttribute('aria-hidden', 'false');
    dispatchUiCoreEvent(this.element, 'shown.ui-core.collapse', {}, 'shown.bs.collapse');
  }

  hide() {
    if (!this.element.classList.contains('show')) return;
    if (!dispatchUiCoreEvent(this.element, 'hide.ui-core.collapse', {}, 'hide.bs.collapse')) return;
    this.element.classList.remove('show');
    this.element.setAttribute('aria-hidden', 'true');
    dispatchUiCoreEvent(this.element, 'hidden.ui-core.collapse', {}, 'hidden.bs.collapse');
  }

  toggle() {
    if (this.element.classList.contains('show')) {
      this.hide();
    } else {
      this.show();
    }
  }

  dispose() {
    collapseInstances.delete(this.element);
  }
}

function createBackdrop(): HTMLDivElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop fade show';
  return backdrop;
}

interface ModalConfig {
  backdrop: boolean;
  keyboard: boolean;
  [key: string]: unknown;
}

class Modal {
  static activeInstance: Modal | null = null;

  declare element: HTMLElement;
  declare config: ModalConfig;
  declare backdrop: HTMLDivElement | null;
  declare isShown: boolean;
  declare previousActiveElement: HTMLElement | null;
  declare _boundKeydown: (event: KeyboardEvent) => void;
  declare _boundClick: (event: Event) => void;

  static getInstance(element: Element): Modal | null {
    return modalInstances.get(element) || null;
  }

  static getOrCreateInstance(element: HTMLElement, config: Partial<ModalConfig> = {}): Modal {
    return Modal.getInstance(element) || new Modal(element, config);
  }

  constructor(element: HTMLElement, config: Partial<ModalConfig> = {}) {
    if (!element) {
      throw new Error('Modal requires an element.');
    }
    const existing = Modal.getInstance(element);
    if (existing) {
      return existing;
    }
    this.element = element;
    this.config = {
      backdrop: true,
      keyboard: true,
      ...config,
    };
    this.backdrop = null;
    this.isShown = false;
    this.previousActiveElement = null;
    this._boundKeydown = this._handleKeydown.bind(this);
    this._boundClick = this._handleClick.bind(this);
    this.element.addEventListener('click', this._boundClick);
    modalInstances.set(element, this);
  }

  _handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.config.keyboard !== false) {
      event.preventDefault();
      this.hide();
    }
  }

  _handleClick(event: Event): void {
    const dismiss = (event.target as Element | null)?.closest?.('[data-ui-core-dismiss="modal"], [data-bs-dismiss="modal"]');
    if (dismiss && this.element.contains(dismiss)) {
      event.preventDefault();
      this.hide();
      return;
    }

    if (this.config.backdrop && event.target === this.element) {
      this.hide();
    }
  }

  show() {
    if (this.isShown) return;
    if (!dispatchUiCoreEvent(this.element, 'show.ui-core.modal', {}, 'show.bs.modal')) return;

    if (Modal.activeInstance && Modal.activeInstance !== this) {
      Modal.activeInstance.hide();
    }

    this.previousActiveElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.isShown = true;
    this.element.style.display = 'grid';
    this.element.removeAttribute('aria-hidden');
    this.element.classList.add('show', 'active');
    document.body.classList.add('modal-open');
    document.body.style.overflow = 'hidden';

    if (this.config.backdrop) {
      this.backdrop = createBackdrop();
      this.backdrop.addEventListener('click', () => {
        this.hide();
      });
      document.body.appendChild(this.backdrop);
    }

    document.addEventListener('keydown', this._boundKeydown, true);
    Modal.activeInstance = this;
    dispatchUiCoreEvent(this.element, 'shown.ui-core.modal', {}, 'shown.bs.modal');
  }

  hide() {
    if (!this.isShown) return;
    if (!dispatchUiCoreEvent(this.element, 'hide.ui-core.modal', {}, 'hide.bs.modal')) return;

    this.isShown = false;
    this.element.classList.remove('show', 'active');
    this.element.setAttribute('aria-hidden', 'true');
    this.element.style.display = 'none';
    this.backdrop?.remove();
    this.backdrop = null;
    document.removeEventListener('keydown', this._boundKeydown, true);

    if (Modal.activeInstance === this) {
      Modal.activeInstance = null;
    }
    if (!Modal.activeInstance) {
      document.body.classList.remove('modal-open');
      document.body.style.overflow = '';
    }

    if (this.previousActiveElement && typeof this.previousActiveElement.focus === 'function') {
      this.previousActiveElement.focus();
    }

    dispatchUiCoreEvent(this.element, 'hidden.ui-core.modal', {}, 'hidden.bs.modal');
  }

  dispose() {
    this.hide();
    this.element.removeEventListener('click', this._boundClick);
    modalInstances.delete(this.element);
  }
}

const uiCoreNamespace = {
  Dropdown,
  Collapse,
  Modal,
};

if (typeof window !== 'undefined') {
  window.uiCore = uiCoreNamespace;
}

if (typeof globalThis !== 'undefined') {
  (globalThis as { uiCore?: typeof uiCoreNamespace }).uiCore = uiCoreNamespace;
}

export default uiCoreNamespace;
