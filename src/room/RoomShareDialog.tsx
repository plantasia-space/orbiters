/**
 * @file src/room/RoomShareDialog.tsx
 * @description The room as a picture, shown before it goes anywhere.
 *
 * This exists because of what the OS share sheet is on a desktop. On a phone the sheet is the whole
 * point — Instagram, WhatsApp and Messages are all in it, and handing the card to it is the shortest
 * path from a room to a story. On a Mac none of those apps exist, so the same call raises a menu
 * offering AirDrop and Reminders: three destinations nobody wants, in a popover the OS anchors
 * wherever it likes. Calling it there was never going to be good, however the button was drawn.
 *
 * So the press opens this instead. You see the card — which is worth seeing, since it is the thing
 * being posted — and underneath it exactly one action: the share sheet where the sheet is useful, a
 * download where it is not. The desktop path never summons a menu at all.
 */
import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from 'plantasia.space-design/react';
import { Download, Link, Share2 } from 'lucide-react';
import { prefersOsShare, shareOrSaveStoryCard } from './shareStoryCard';

export interface RoomShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The finished card. Built before the press so the share sheet can open inside the gesture. */
  file: File;
  /** Rides along on a phone share, where a tappable link is worth having. */
  inviteUrl: string | null;
  /**
   * Copying is the waiting room's, not this dialog's — one owner for the clipboard, one place the
   * refusal is handled. This is the same press as the button behind, and `copied` is the same flag,
   * so the confirmation reads identically wherever it is given.
   */
  onCopyLink: () => void;
  copied: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}

export function RoomShareDialog({
  open,
  onOpenChange,
  file,
  inviteUrl,
  onCopyLink,
  copied,
  t,
}: RoomShareDialogProps) {
  // Held for as long as the dialog is on screen and released when it closes. An object URL pins the
  // whole PNG in memory, and a room can be shared more than once.
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreviewUrl(null);
    };
  }, [open, file]);

  // Asked once per open rather than per render: it cannot change while the dialog is up, and it
  // decides both the label and the icon, which must agree.
  const willShare = prefersOsShare(file);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Same idiom as the waiting room behind it: `dark` plus the portal-surface bridge, without
          which the library's variants resolve against the host document and come up unreadable. */}
      <DialogContent className="dark orb-studio__portal-surface orb-room-share" style={{ maxWidth: '24rem' }}>
        <DialogHeader style={{ textAlign: 'center' }}>
          <DialogTitle>{t('room.waiting.shareRoom')}</DialogTitle>
          <DialogDescription>{t('room.waiting.shareHint')}</DialogDescription>
        </DialogHeader>
        {/* Sized in the stylesheet, not here. The card is 9:16 and this dialog has no height of its
            own — an inline height would win over the media query that has to shrink it on a phone,
            and an uncapped one would push the action button off both ends of the screen. */}
        {previewUrl ? (
          <img className="orb-room-share__preview" src={previewUrl} alt="" />
        ) : null}
        {/*
          Two ways out, and they are not the same errand. The picture is for a story, where a link
          would be dead text; the link is for the one person you are messaging, where it is a tap
          into the room and beats reading a code aloud. Whoever opened this may have come for
          either, so both are here — the link quiet above, the picture the one being offered.
        */}
        {inviteUrl ? (
          <Button type="button" variant="secondary" onClick={onCopyLink}>
            <Link />
            {copied ? t('room.waiting.copied') : t('room.waiting.copyLink')}
          </Button>
        ) : null}
        <Button type="button" onClick={() => void shareOrSaveStoryCard(file, inviteUrl)}>
          {willShare ? <Share2 /> : <Download />}
          {willShare ? t('room.waiting.shareAction') : t('room.waiting.saveAction')}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
