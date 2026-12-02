/**
 * @file src/room/chat/ReportChatMessageDialog.tsx
 * @description Report a room chat message — the SAME three-step report flow the website uses
 * (reason → details → review & confirm), matching its step structure, wording, layout rhythm, and
 * button hierarchy so reporting feels like one product everywhere. It speaks the same structured
 * payload to the same endpoint. Two deliberate chat-specific differences: chat is ephemeral, so the
 * report carries an embedded snapshot of the message (text + sender ids + room + relay stamps)
 * captured at submit time — moderators can act with no chat storage anywhere; and where the website
 * asks WHICH surface is being reported, chat shows the quoted message (the surface is fixed).
 *
 * Desktop renders a centered dialog, mobile a bottom drawer (the report flow is a deliberate user
 * gesture, so a modal surface is fine here — the never-interrupt rule is about UNPROMPTED chrome).
 */
import React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  Input,
  RadioGroup,
  RadioGroupItem,
  Textarea,
  useIsMobileNav,
} from 'plantasia.space-design/react';
import { submitChatMessageReport } from '../chatModeration';
import {
  copyrightReasonCodes,
  reasonCategoryByCode,
  reportReasonGroups,
  reportReasonLabels,
} from './reportReasons';
import type { ChatMessageLike, ChatStoreLike } from './types';

type ReportChatMessageDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: ChatMessageLike | null;
  roomId: string | null;
  /**
   * The chat store, so the report can carry the conversation around the message. A single line
   * read alone is usually unjudgeable; the window is what makes the moderator's call possible.
   */
  chat?: ChatStoreLike | null;
  /** Called after a successful submit (or an already-reported response). */
  onReported?: (msgId: string) => void;
  /** Quiet confirmation surface (the app's existing toast seam). */
  showToast?: (text: string, type?: string) => void;
};

type CopyrightDetails = {
  isRightsHolder: boolean | null;
  originalWorkUrl: string;
  reportedContentUrl: string;
  details: string;
};

const initialCopyright: CopyrightDetails = {
  isRightsHolder: null,
  originalWorkUrl: '',
  reportedContentUrl: '',
  details: '',
};

const NOT_PROVIDED = 'Not provided';

// The website's bordered section box (rounded-md border border-border p-3), inline because the
// orbiters app has no Tailwind build — only the design lib's bundled utilities exist here.
const sectionBoxStyle: React.CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: '0.375rem',
  padding: '0.75rem',
};

// The website's summary box adds a faint muted wash over the section box.
const summaryBoxStyle: React.CSSProperties = {
  ...sectionBoxStyle,
  background: 'color-mix(in srgb, var(--muted) 30%, transparent)',
};

// The website's inline submit-error box (destructive-tinted border + wash).
const errorBoxStyle: React.CSSProperties = {
  border: '1px solid color-mix(in srgb, var(--destructive) 40%, transparent)',
  background: 'color-mix(in srgb, var(--destructive) 10%, transparent)',
  borderRadius: '0.375rem',
  padding: '0.5rem 0.75rem',
  color: 'var(--destructive)',
};

export function ReportChatMessageDialog({
  open,
  onOpenChange,
  message,
  roomId,
  chat = null,
  onReported,
  showToast,
}: ReportChatMessageDialogProps) {
  const isMobile = useIsMobileNav();
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [reasonCode, setReasonCode] = React.useState<string>('');
  const [details, setDetails] = React.useState('');
  const [copyright, setCopyright] = React.useState<CopyrightDetails>(initialCopyright);
  const [goodFaithConfirmed, setGoodFaithConfirmed] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setStep(1);
      setReasonCode('');
      setDetails('');
      setCopyright(initialCopyright);
      setGoodFaithConfirmed(false);
      setSubmitting(false);
      setSubmitError(null);
    }
  }, [open]);

  const isCopyrightReason = reasonCode ? copyrightReasonCodes.has(reasonCode) : false;
  const canContinueFromStepOne = Boolean(reasonCode);
  const canContinueFromStepTwo = !isCopyrightReason || copyright.isRightsHolder !== null;
  const canSubmit = canContinueFromStepOne && canContinueFromStepTwo && goodFaithConfirmed;

  const detailsSummary = details.trim() || NOT_PROVIDED;
  const copyrightDetailsSummary = copyright.details.trim() || NOT_PROVIDED;
  const originalWorkUrlSummary = copyright.originalWorkUrl.trim() || NOT_PROVIDED;
  const reportedContentUrlSummary = copyright.reportedContentUrl.trim() || NOT_PROVIDED;
  const rightsHolderSummary =
    copyright.isRightsHolder === null ? NOT_PROVIDED : copyright.isRightsHolder ? 'Yes' : 'No';

  const handleSubmit = React.useCallback(async () => {
    if (!message || !reasonCode || !goodFaithConfirmed || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    const result = await submitChatMessageReport({
      message,
      roomId,
      chat,
      reasonCategory: reasonCategoryByCode[reasonCode as keyof typeof reasonCategoryByCode],
      reasonCode,
      details,
      copyright: isCopyrightReason
        ? {
            isRightsHolder: copyright.isRightsHolder,
            ...(copyright.originalWorkUrl.trim() ? { originalWorkUrl: copyright.originalWorkUrl.trim() } : {}),
            ...(copyright.reportedContentUrl.trim()
              ? { reportedContentUrl: copyright.reportedContentUrl.trim() }
              : {}),
            ...(copyright.details.trim() ? { details: copyright.details.trim() } : {}),
          }
        : undefined,
    });
    setSubmitting(false);
    if (result.ok) {
      showToast?.(
        result.alreadyReported ? 'Thanks, you already reported this.' : 'Thanks, your report was submitted.',
        'success',
      );
      onReported?.(message.msgId);
      onOpenChange(false);
      return;
    }
    setSubmitError(result.message ?? 'Failed to submit report');
  }, [
    copyright,
    details,
    goodFaithConfirmed,
    isCopyrightReason,
    message,
    onOpenChange,
    onReported,
    reasonCode,
    roomId,
    showToast,
    submitting,
  ]);

  const renderStepBody = () => {
    if (step === 1) {
      return (
        <div className="flex flex-col gap-4">
          <p className="text-sm font-medium">Reason</p>
          <RadioGroup value={reasonCode} onValueChange={(value: string) => setReasonCode(value)}>
            {reportReasonGroups.map((group) => (
              <div key={group.category} className="flex flex-col gap-2" style={sectionBoxStyle}>
                <p className="text-xs font-semibold" style={{ color: 'var(--muted-foreground)' }}>
                  {group.label}
                </p>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: isMobile ? '1fr' : 'repeat(2, minmax(0, 1fr))',
                    gap: '0.5rem',
                  }}
                >
                  {group.codes.map((code) => (
                    <label key={code} className="flex items-start gap-2 text-sm" style={{ cursor: 'pointer' }}>
                      <RadioGroupItem value={code} style={{ marginTop: '0.125rem' }} />
                      <span>{reportReasonLabels[code as keyof typeof reportReasonLabels]}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </RadioGroup>
        </div>
      );
    }

    if (step === 2) {
      return (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">What are you reporting?</p>
            <div className="text-sm break-words" style={{ ...sectionBoxStyle, color: 'var(--muted-foreground)' }}>
              <span className="font-medium" style={{ color: 'var(--foreground)' }}>
                {message?.from?.displayName || 'Someone'}
              </span>
              {': '}
              {message?.text}
            </div>
          </div>
          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium">
              Please provide more detail as to why you're reporting this content
            </span>
            <Textarea
              value={details}
              onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setDetails(event.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="Include URLs to original content, timestamps, usernames, or other useful resources."
            />
          </label>
          {isCopyrightReason ? (
            <div className="flex flex-col gap-3" style={sectionBoxStyle}>
              <p className="text-sm font-medium">Copyright details</p>
              <div className="flex flex-col gap-2">
                <p className="text-sm">Are you the rights holder?</p>
                <RadioGroup
                  value={copyright.isRightsHolder === null ? '' : copyright.isRightsHolder ? 'yes' : 'no'}
                  onValueChange={(value: string) =>
                    setCopyright((prev) => ({ ...prev, isRightsHolder: value === 'yes' }))
                  }
                  className="flex gap-4"
                >
                  <label className="flex items-center gap-2 text-sm" style={{ cursor: 'pointer' }}>
                    <RadioGroupItem value="yes" />
                    <span>Yes</span>
                  </label>
                  <label className="flex items-center gap-2 text-sm" style={{ cursor: 'pointer' }}>
                    <RadioGroupItem value="no" />
                    <span>No</span>
                  </label>
                </RadioGroup>
              </div>
              <Input
                value={copyright.originalWorkUrl}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  setCopyright((prev) => ({ ...prev, originalWorkUrl: event.target.value }))
                }
                placeholder="URL to your original content"
              />
              <Input
                value={copyright.reportedContentUrl}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  setCopyright((prev) => ({ ...prev, reportedContentUrl: event.target.value }))
                }
                placeholder="URL to the reported content"
              />
              <Textarea
                value={copyright.details}
                onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
                  setCopyright((prev) => ({ ...prev, details: event.target.value }))
                }
                rows={3}
                placeholder="Add any other useful resources or rights information."
              />
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-4">
        <div className="text-sm" style={summaryBoxStyle}>
          <p className="break-words">
            <span className="font-medium">Reason: </span>
            {reasonCode ? reportReasonLabels[reasonCode as keyof typeof reportReasonLabels] : '-'}
          </p>
          <p className="break-words" style={{ color: 'var(--muted-foreground)' }}>
            <span className="font-medium" style={{ color: 'var(--foreground)' }}>
              Message:{' '}
            </span>
            {message?.text}
          </p>
          <p className="break-words" style={{ marginTop: '0.5rem', whiteSpace: 'pre-wrap' }}>
            <span className="font-medium">Details: </span>
            {detailsSummary}
          </p>
          {isCopyrightReason ? (
            <div
              className="flex flex-col gap-1"
              style={{ marginTop: '0.75rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}
            >
              <p className="break-words">
                <span className="font-medium">Rights holder: </span>
                {rightsHolderSummary}
              </p>
              <p className="break-words">
                <span className="font-medium">Original work URL: </span>
                {originalWorkUrlSummary}
              </p>
              <p className="break-words">
                <span className="font-medium">Reported content URL: </span>
                {reportedContentUrlSummary}
              </p>
              <p className="break-words" style={{ whiteSpace: 'pre-wrap' }}>
                <span className="font-medium">Copyright details: </span>
                {copyrightDetailsSummary}
              </p>
            </div>
          ) : null}
        </div>
        <label className="flex items-start gap-2 text-sm" style={{ cursor: 'pointer' }}>
          <Checkbox
            checked={goodFaithConfirmed}
            onCheckedChange={(value: unknown) => setGoodFaithConfirmed(value === true)}
          />
          <span>I confirm that the information provided is accurate and submitted in good faith.</span>
        </label>
        {submitError ? (
          <p className="text-sm" style={errorBoxStyle}>
            {submitError}
          </p>
        ) : null}
      </div>
    );
  };

  const footer = (
    <div className="flex items-center gap-2" style={{ justifyContent: 'flex-end' }}>
      <Button
        type="button"
        variant="outline"
        disabled={submitting}
        onClick={() => {
          if (step === 1) onOpenChange(false);
          else {
            setSubmitError(null);
            setStep((prev) => (prev - 1) as 1 | 2);
          }
        }}
      >
        {step === 1 ? 'Cancel' : 'Back'}
      </Button>
      {step < 3 ? (
        <Button
          type="button"
          onClick={() => setStep((prev) => (prev + 1) as 2 | 3)}
          disabled={step === 1 ? !canContinueFromStepOne : !canContinueFromStepTwo}
        >
          Continue
        </Button>
      ) : (
        <Button type="button" onClick={handleSubmit} disabled={!canSubmit || submitting}>
          {submitting ? 'Submitting...' : 'Submit report'}
        </Button>
      )}
    </div>
  );

  const title = 'Report message';
  const description = `Step ${step} of 3`;

  if (!isMobile) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="dark flex flex-col gap-0"
          style={{ maxHeight: '85vh', maxWidth: '42rem', overflow: 'hidden', padding: 0, zIndex: 130 }}
        >
          <DialogHeader style={{ padding: '1.5rem 1.5rem 0.75rem', flexShrink: 0 }}>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.5rem' }}>{renderStepBody()}</div>
          <div style={{ flexShrink: 0, borderTop: '1px solid var(--border)', padding: '1rem 1.5rem' }}>
            {footer}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="dark flex flex-col" style={{ maxHeight: '95vh', zIndex: 130 }}>
        <DrawerHeader style={{ flexShrink: 0, textAlign: 'left' }}>
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerDescription>{description}</DrawerDescription>
        </DrawerHeader>
        <div style={{ flex: 1, overflowY: 'auto', padding: '0.5rem 1rem' }}>{renderStepBody()}</div>
        <div style={{ flexShrink: 0, borderTop: '1px solid var(--border)', padding: '1rem' }}>{footer}</div>
      </DrawerContent>
    </Drawer>
  );
}
