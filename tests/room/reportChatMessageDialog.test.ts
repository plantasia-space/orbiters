// @vitest-environment jsdom
/**
 * The chat-message report dialog: the website's three-step report flow (reason → details →
 * review & confirm) with the same wording, section rhythm, and button hierarchy — plus the two
 * chat-specific differences (the quoted message stands in for the surface question; the payload
 * embeds the ephemeral message snapshot). Rendered with the design lib mocked to plain elements
 * (same depth as the chat panel tests).
 */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { submitChatMessageReport as SubmitReport } from '../../src/room/chatModeration';
import type { ChatMessageLike } from '../../src/room/chat/types';

const mobileNav = false;

/** What the plain-element stand-ins pass through to the DOM. */
type MockProps = { children?: React.ReactNode; [key: string]: unknown };

vi.mock('plantasia.space-design/react', () => {
  const passthrough = ({ children, ...props }: MockProps) => React.createElement('div', props, children);
  const button = ({ children, onClick, disabled }: { children?: React.ReactNode; onClick?: () => void; disabled?: boolean }) =>
    React.createElement('button', { onClick, disabled }, children);
  // The real RadioGroup owns selection via onValueChange; wire the mock the same way so a click on
  // an item drives the component's state.
  const RadioCtx = React.createContext<((value: string) => void) | null | undefined>(null);
  const RadioGroup = ({ children, onValueChange, value: _value, ...props }: MockProps & { onValueChange?: (value: string) => void; value?: string }) =>
    React.createElement(
      RadioCtx.Provider,
      { value: onValueChange },
      React.createElement('div', props, children),
    );
  const RadioGroupItem = ({ value, style }: { value: string; style?: React.CSSProperties }) =>
    React.createElement(RadioCtx.Consumer, null, ((onValueChange: ((value: string) => void) | null | undefined) =>
      React.createElement('input', {
        type: 'radio',
        value,
        style,
        onClick: () => onValueChange?.(value),
      })) as unknown as React.ReactNode);
  return {
    Button: button,
    Checkbox: ({ checked, onCheckedChange }: { checked?: boolean; onCheckedChange?: (checked: boolean) => void }) =>
      React.createElement('input', {
        type: 'checkbox',
        checked: Boolean(checked),
        onChange: () => onCheckedChange?.(!checked),
      }),
    Dialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? React.createElement('div', null, children) : null),
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    Drawer: ({ open, children }: { open: boolean; children?: React.ReactNode }) =>
      (open ? React.createElement('div', { 'data-mock-drawer': true }, children) : null),
    DrawerContent: passthrough,
    DrawerDescription: passthrough,
    DrawerHeader: passthrough,
    DrawerTitle: passthrough,
    Input: ({ onChange, ...props }: MockProps & { onChange?: React.ChangeEventHandler<HTMLInputElement> }) => React.createElement('input', { ...props, onChange }),
    RadioGroup,
    RadioGroupItem,
    Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => React.createElement('textarea', props),
    useIsMobileNav: () => mobileNav,
  };
});

vi.mock('plantasia.space-design/styles.css', () => ({}));

const submitChatMessageReport = vi.fn<typeof SubmitReport>(async () => ({ ok: true }));
vi.mock('../../src/room/chatModeration', () => ({
  submitChatMessageReport: (...args: Parameters<typeof SubmitReport>) => submitChatMessageReport(...args),
}));

import { ReportChatMessageDialog } from '../../src/room/chat/ReportChatMessageDialog';

const MESSAGE = {
  msgId: 'm-1',
  seq: 7,
  serverTs: 1234,
  text: 'hello room',
  from: { clientId: 'client-peer', displayName: 'Peer', userId: null },
} as ChatMessageLike;

let host: HTMLDivElement;
let root: Root;
const showToast = vi.fn();
const onOpenChange = vi.fn();
const onReported = vi.fn();

function renderDialog(props = {}) {
  act(() => {
    root.render(
      React.createElement(ReportChatMessageDialog, {
        open: true,
        onOpenChange,
        message: MESSAGE,
        roomId: 'r1',
        onReported,
        showToast,
        ...props,
      }),
    );
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const textOf = () => host.textContent ?? '';
const buttonByLabel = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === label) ?? null;
const click = (el: Element | null) => act(() => el!.dispatchEvent(new MouseEvent('click', { bubbles: true })));

/** Advance from step 1 by choosing `reasonCode`, then pressing Continue. */
function chooseReasonAndContinue(reasonCode: string) {
  click(host.querySelector(`input[type="radio"][value="${reasonCode}"]`));
  click(buttonByLabel('Continue'));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  vi.clearAllMocks();
  submitChatMessageReport.mockResolvedValue({ ok: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('report dialog — step structure and wording (matches the website flow)', () => {
  it('step 1: grouped reason list, Continue locked until a reason is chosen', () => {
    renderDialog();
    expect(textOf()).toContain('Report message');
    expect(textOf()).toContain('Step 1 of 3');
    expect(textOf()).toContain('Reason');
    // Same taxonomy groups, same order, sentence-case labels (never all-caps).
    for (const group of ['Safety & conduct', 'Music & rights', 'Platform misuse', 'Other']) {
      expect(textOf()).toContain(group);
    }
    expect(buttonByLabel('Cancel')).toBeTruthy();
    expect(buttonByLabel('Continue')!.disabled).toBe(true);

    click(host.querySelector('input[type="radio"][value="harassmentAbuse"]'));
    expect(buttonByLabel('Continue')!.disabled).toBe(false);
  });

  it('step 2: quoted message stands in for the surface question, details prompt matches the website', () => {
    renderDialog();
    chooseReasonAndContinue('harassmentAbuse');
    expect(textOf()).toContain('Step 2 of 3');
    expect(textOf()).toContain('What are you reporting?');
    expect(textOf()).toContain('Peer');
    expect(textOf()).toContain('hello room');
    expect(textOf()).toContain("Please provide more detail as to why you're reporting this content");
    expect(host.querySelector('textarea')?.placeholder).toBe(
      'Include URLs to original content, timestamps, usernames, or other useful resources.',
    );
    // Non-copyright reasons show no rights questions.
    expect(textOf()).not.toContain('Copyright details');
    expect(buttonByLabel('Back')).toBeTruthy();
  });

  it('step 2: a copyright reason adds the rights questions with the website placeholders, and gates Continue', () => {
    renderDialog();
    chooseReasonAndContinue('copyrightInfringement');
    expect(textOf()).toContain('Copyright details');
    expect(textOf()).toContain('Are you the rights holder?');
    const placeholders = [...host.querySelectorAll<HTMLInputElement>('input[placeholder]')].map((i) => i.placeholder);
    expect(placeholders).toContain('URL to your original content');
    expect(placeholders).toContain('URL to the reported content');
    // Continue stays locked until the rights-holder question is answered.
    expect(buttonByLabel('Continue')!.disabled).toBe(true);
    click(host.querySelector('input[type="radio"][value="yes"]'));
    expect(buttonByLabel('Continue')!.disabled).toBe(false);
  });

  it('step 3: review summary (reason, message, details with Not provided), good-faith gate, Submit report', () => {
    renderDialog();
    chooseReasonAndContinue('harassmentAbuse');
    click(buttonByLabel('Continue'));
    expect(textOf()).toContain('Step 3 of 3');
    expect(textOf()).toContain('Reason: Harassment or abusive behavior');
    expect(textOf()).toContain('Message: hello room');
    expect(textOf()).toContain('Details: Not provided');
    expect(textOf()).toContain(
      'I confirm that the information provided is accurate and submitted in good faith.',
    );
    const submit = buttonByLabel('Submit report');
    expect(submit!.disabled).toBe(true);
    click(host.querySelector('input[type="checkbox"]'));
    expect(buttonByLabel('Submit report')!.disabled).toBe(false);
  });

  it('step 3: a copyright reason includes the rights summary block with Not provided fallbacks', () => {
    renderDialog();
    chooseReasonAndContinue('copyrightInfringement');
    click(host.querySelector('input[type="radio"][value="yes"]'));
    click(buttonByLabel('Continue'));
    expect(textOf()).toContain('Rights holder: Yes');
    expect(textOf()).toContain('Original work URL: Not provided');
    expect(textOf()).toContain('Reported content URL: Not provided');
    expect(textOf()).toContain('Copyright details: Not provided');
  });
});

describe('report dialog — submit (payload unchanged, website outcome wording)', () => {
  it('submits the same structured body with the message snapshot payload untouched', async () => {
    renderDialog();
    chooseReasonAndContinue('harassmentAbuse');
    click(buttonByLabel('Continue'));
    click(host.querySelector('input[type="checkbox"]'));
    click(buttonByLabel('Submit report'));
    await flush();
    expect(submitChatMessageReport).toHaveBeenCalledWith({
      message: MESSAGE,
      roomId: 'r1',
      // The chat store travels with the report so the snapshot can carry the surrounding
      // conversation; the dialog itself captures nothing.
      chat: null,
      reasonCategory: 'safetyConduct',
      reasonCode: 'harassmentAbuse',
      details: '',
      copyright: undefined,
    });
    expect(showToast).toHaveBeenCalledWith('Thanks, your report was submitted.', 'success');
    expect(onReported).toHaveBeenCalledWith('m-1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('maps alreadyReported and failures to the website wording', async () => {
    submitChatMessageReport.mockResolvedValueOnce({ ok: true, alreadyReported: true });
    renderDialog();
    chooseReasonAndContinue('spamScam');
    click(buttonByLabel('Continue'));
    click(host.querySelector('input[type="checkbox"]'));
    click(buttonByLabel('Submit report'));
    await flush();
    expect(showToast).toHaveBeenCalledWith('Thanks, you already reported this.', 'success');

    submitChatMessageReport.mockResolvedValueOnce({ ok: false });
    click(buttonByLabel('Submit report'));
    await flush();
    expect(textOf()).toContain('Failed to submit report');
  });
});
