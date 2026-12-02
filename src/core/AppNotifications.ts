import { getT } from '../i18n/index';
import { getToastSink, isToastKindSuppressed, suppressToastKind } from '../ui/react/toastBridge';
import type { ToastAction, ToastType } from '../ui/react/toastBridge';

/** One ui-core modal, as much of it as this file drives. */
interface UiCoreModalInstance {
    show(): void;
    hide(): void;
    dispose(): void;
}

/** The ui-core namespace a host page provides as a global (`uiCore`). */
interface UiCoreNamespace {
    Modal?: {
        new (element: HTMLElement, options: { backdrop: boolean; keyboard: boolean }): UiCoreModalInstance;
        getInstance(element: HTMLElement): UiCoreModalInstance | null;
    };
}

declare global {
    interface Window {
        uiCore?: UiCoreNamespace;
    }
}

function getUiCoreNamespace(): UiCoreNamespace | null {
    const scope = globalThis as { uiCore?: UiCoreNamespace };
    if (typeof globalThis !== 'undefined' && scope.uiCore) {
        return scope.uiCore;
    }
    if (typeof window !== 'undefined' && window.uiCore) {
        return window.uiCore;
    }
    return null;
}

/**
 * @file AppNotifications.ts
 * @description Manages application notifications, including toast messages and modals.
 * @version 2.0.0
 */

export class AppNotifications {
    notificationContainer: HTMLElement | null;

    /**
     * Creates an instance of AppNotifications.
     * Container resolution is deferred to first use: this module constructs a singleton at import
     * time, and a package consumer may evaluate the graph before the document (or `<body>`) exists.
     */
    constructor() {
        this.notificationContainer = null;
    }

    /**
     * Resolves — and on first toast creates — the notification container. Lazy so importing this
     * module has no DOM side effect. Returns null when no usable document exists yet.
     */
    getContainer(): HTMLElement | null {
        if (this.notificationContainer?.isConnected) return this.notificationContainer;
        if (typeof document === 'undefined' || !document.body) return null;

        let container = document.getElementById('notification-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'notification-container';
            document.body.appendChild(container);
        }
        this.notificationContainer = container;
        return container;
    }

    /**
     * Removes any orphaned loader fragments that should never persist in the
     * notifications layer after app startup completes. Sweep-only: never creates the container.
     */
    clearTransientLoaders(): void {
        const container =
            this.notificationContainer ??
            (typeof document !== 'undefined' ? document.getElementById('notification-container') : null);
        if (!container) return;
        const orphanLoaders = container.querySelectorAll(
            '.loading-container'
        );
        orphanLoaders.forEach((node) => node.remove());
    }

    /**
     * Displays a toast notification.
     * @param message - The message to display in the toast.
     * @param type - The type of notification ('info', 'success', 'warning', 'error').
     * @param duration - Duration in milliseconds before the toast disappears.
     * @param kind - Optional category tag. A teaching toast the user deliberately
     *   closes is muted for that whole kind from then on (e.g. 'midi-learn'); see toastBridge.
     * @param action - Optional button that does what the toast offers (the React toaster draws it).
     */
    showToast(message: string, type: string = 'info', duration: number = 6000, kind: string | null = null, action: ToastAction | null = null): void {
        // The user muted this kind of toast before (closed one deliberately) — drop it silently.
        if (kind && isToastKindSuppressed(kind)) return;

        // Sweep any orphaned boot-loader fragments regardless of render path (cheap, idempotent).
        this.clearTransientLoaders();

        // Tier-1 migration: when the React shell is mounted, render through the design-lib <Toaster>
        // (sonner) instead of the legacy DOM toast. One owner; the legacy path below stays only for
        // the non-React UI and is removed at the go-live gate (cleanup-ledger).
        const sink = getToastSink();
        if (sink) {
            // The sink renders the four known types; any other word is passed on as the caller wrote it.
            sink(message, type as ToastType, { duration, kind: kind ?? undefined, ...(action ? { action } : {}) });
            return;
        }

        // Create the toast element
        const toast = document.createElement('div');
        toast.className = `notification-toast notification-toast-${type}`;
        const messageSpan = document.createElement('span');
        messageSpan.className = 'notification-toast-message';
        messageSpan.textContent = message;
        toast.appendChild(messageSpan);

        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'notification-toast-close';
        closeButton.setAttribute('aria-label', getT()('common.close'));
        closeButton.textContent = '×';
        toast.appendChild(closeButton);
    
        // Append the toast to the notification container (created on first use; a toast fired
        // before any document/body exists is dropped — there is nowhere to render it).
        const container = this.getContainer();
        if (!container) return;
        container.appendChild(toast);

        const removeToast = () => {
            if (toast.parentNode === container) {
                toast.classList.add('fade-out');
                setTimeout(() => {
                    if (toast.parentNode === container) {
                        container.removeChild(toast);
                    }
                }, 300); // Match the fade-out animation duration
            }
        };

        if (action) {
            const actionButton = document.createElement('button');
            actionButton.type = 'button';
            actionButton.className = 'notification-toast-action';
            actionButton.textContent = action.label;
            actionButton.addEventListener('click', () => {
                clearTimeout(timeoutId);
                removeToast();
                action.onClick();
            });
            toast.insertBefore(actionButton, closeButton);
        }

        closeButton.addEventListener('click', () => {
            // Deliberate close of a kinded teaching toast mutes that kind (parity with the sonner path).
            if (kind) suppressToastKind(kind);
            clearTimeout(timeoutId);
            removeToast();
        });

        // Set a timeout to remove the toast after the specified duration
        const timeoutId = setTimeout(removeToast, duration);
    }

    /**
     * Displays a universal modal using ui-core and returns a promise that resolves when the modal is closed.
     * @param title - The title of the modal.
     * @param content - The content of the modal.
     * @param buttonText - The text for the primary button.
     * @returns Resolves when the modal is closed.
     */
    showUniversalModal(title: string, content: string | HTMLElement, buttonText: string | null = null): Promise<void> {
        return new Promise<void>((resolve) => {
            const modalElement = document.getElementById('universalModal');
            const uiCoreNs = getUiCoreNamespace();
            if (!modalElement) {
                console.error('AppNotifications: Universal Modal element not found.');
                resolve();
                return;
            }
            const Modal = uiCoreNs?.Modal;
            if (!Modal) {
                console.error('AppNotifications: ui-core modal API unavailable.');
                resolve();
                return;
            }

            const t = getT();
            const resolvedButtonText =
                typeof buttonText === 'string' && buttonText.length
                    ? buttonText
                    : t('common.close');
    
            // Update modal title
            const modalTitle = modalElement.querySelector<HTMLElement>('.modal-title')!;
            modalTitle.textContent = title;
    
            // Update modal body
            const modalBody = modalElement.querySelector<HTMLElement>('.modal-body .modal-content-wrapper')!;
            modalBody.innerHTML = ''; // Clear any existing content
            if (typeof content === 'string') {
                modalBody.innerHTML = content; // Add string content as HTML
            } else if (content instanceof HTMLElement) {
                modalBody.appendChild(content); // Append HTMLElement content
            }
    
            // Update footer button text
            const modalFooterButton = modalElement.querySelector<HTMLButtonElement>('.modal-footer button')!;
            modalFooterButton.textContent = resolvedButtonText;
    
            // Add button click event handler
            const buttonHandler = () => {
                modalFooterButton.removeEventListener('click', buttonHandler);
                const modalInstance = Modal.getInstance(modalElement);
                if (modalInstance) {
                    modalInstance.hide(); // Close the modal
                }
                resolve();
            };
            modalFooterButton.addEventListener('click', buttonHandler);
    
            // Initialize and show the modal
            const modalInstance = new Modal(modalElement, {
                backdrop: true, // Allow clicking outside to close
                keyboard: true  // Allow ESC key to close
            });
            modalInstance.show();
    
            // Cleanup after modal is hidden
            const hiddenHandler = () => {
                modalElement.removeEventListener('hidden.ui-core.modal', hiddenHandler);
                // Remove lingering backdrops if any
                document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
                    backdrop.remove();
                });
                document.body.classList.remove('modal-open');
                document.body.style.overflow = ''; // Restore body scroll behavior
                resolve();
            };
            modalElement.addEventListener('hidden.ui-core.modal', hiddenHandler, { once: true });
    
        });
    }
    closeModal(): void {
        const modalElement = document.getElementById('universalModal');
        const uiCoreNs = getUiCoreNamespace();
        if (modalElement) {
            // Retrieve the ui-core modal instance
            const modalInstance = uiCoreNs?.Modal?.getInstance(modalElement);
            if (modalInstance) {
                modalInstance.hide(); // Hide the modal
                modalElement.addEventListener('hidden.ui-core.modal', () => {
                    modalInstance.dispose(); // Dispose the modal only after it's fully hidden
    
                    // Clear the modal content to avoid lingering references
                    const modalBody = modalElement.querySelector('.modal-body .modal-content-wrapper');
                    if (modalBody) {
                        modalBody.innerHTML = ''; // Clear the content
                    }
    
                    // Remove lingering backdrops
                    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
                        backdrop.remove();
                    });
    
                    // Reset body scroll behavior
                    document.body.classList.remove('modal-open');
                    document.body.style.overflow = '';
                }, { once: true }); // Attach event handler to fire only once
            } else {
                console.warn('No active modal instance found.');
            }
        } else {
            console.warn('Modal element not found or already closed.');
        }
    }

    /**
     * Displays a Parameter Selection Modal with a list of available parameters.
     * @param availableParams - List of available parameters.
     * @returns Resolves with the selected parameter or null if canceled.
     */
    showParameterSelectionModal(availableParams: string[]): Promise<string | null> {
        return new Promise<string | null>((resolve) => {
            // Retrieve the parameter selection modal and its components by their IDs
            const modal = document.getElementById('parameterSelectionModal');
            const parameterList = document.getElementById('parameterList');
            const modalTitle = modal?.querySelector('.modal-title');
            const uiCoreNs = getUiCoreNamespace();
            const Modal = uiCoreNs?.Modal;
        
            if (!modal || !parameterList || !modalTitle || !Modal) {
                console.error('AppNotifications: Parameter Selection Modal structure is incorrect.');
                resolve(null);
                return;
            }
        
            // Clear any existing list items
            parameterList.innerHTML = '';
        
            // Populate the list with available parameters
            availableParams.forEach(param => {
                const listItem = document.createElement('li');
                listItem.classList.add('list-group-item', 'list-group-item-action');
                listItem.textContent = param;

                // Define the click handler for each list item
                listItem.addEventListener('click', () => {
                    modalTitle.textContent = `Mapping MIDI to '${param}'`;
                    const uiCoreModal = getUiCoreNamespace()?.Modal?.getInstance(modal);
                    if (uiCoreModal) {
                        uiCoreModal.hide();
                    }
                    resolve(param);
                });

                // Append the list item to the parameter list
                parameterList.appendChild(listItem);
            });
        
            // Initialize and show the parameter selection modal using ui-core
            const uiCoreModal = new Modal(modal, {
                backdrop: true,
                keyboard: true
            });
            uiCoreModal.show();
        
            // Handle modal dismissal (e.g., clicking outside or pressing ESC)
            modal.addEventListener('hidden.ui-core.modal', () => {
                resolve(null);
            }, { once: true });
        });
    }
}

// Instantiate and export a single instance of AppNotifications
const notifications = new AppNotifications();
export default notifications;
