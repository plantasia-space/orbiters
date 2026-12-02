/**
 * @file src/room/chat/reportReasons.ts
 * @description The platform's report reason taxonomy, as the backend validates it — a direct port
 * of the website's reporting constants so a chat-message report speaks the exact same structured
 * language as every other report. Keep in lockstep with the website's `lib/reporting.ts` and the
 * backend Report model.
 */

/** reasonCode → reasonCategory (the backend requires both, consistently paired). */
export const reasonCategoryByCode = {
  harassmentAbuse: 'safetyConduct',
  hateSpeechDiscrimination: 'safetyConduct',
  violentGraphicContent: 'safetyConduct',
  sexualExplicitContent: 'safetyConduct',
  selfHarmDangerousBehavior: 'safetyConduct',
  copyrightInfringement: 'musicRights',
  unauthorizedUseOfMyContent: 'musicRights',
  impersonationMisleadingAttribution: 'musicRights',
  spamScam: 'platformMisuse',
  sellingRestrictedItems: 'platformMisuse',
  falseMisleadingContent: 'platformMisuse',
  privacyViolation: 'other',
  somethingElse: 'other',
  dontLikeIt: 'other',
};

/** Grouped for the picker, same grouping as the website's report dialog. */
export const reportReasonGroups = [
  {
    category: 'safetyConduct',
    label: 'Safety & conduct',
    codes: [
      'harassmentAbuse',
      'hateSpeechDiscrimination',
      'violentGraphicContent',
      'sexualExplicitContent',
      'selfHarmDangerousBehavior',
    ],
  },
  {
    category: 'musicRights',
    label: 'Music & rights',
    codes: ['copyrightInfringement', 'unauthorizedUseOfMyContent', 'impersonationMisleadingAttribution'],
  },
  {
    category: 'platformMisuse',
    label: 'Platform misuse',
    codes: ['spamScam', 'sellingRestrictedItems', 'falseMisleadingContent'],
  },
  {
    category: 'other',
    label: 'Other',
    codes: ['privacyViolation', 'somethingElse', 'dontLikeIt'],
  },
];

export const reportReasonLabels = {
  harassmentAbuse: 'Harassment or abusive behavior',
  hateSpeechDiscrimination: 'Hate speech or discrimination',
  violentGraphicContent: 'Violent or graphic content',
  sexualExplicitContent: 'Sexual or explicit content',
  selfHarmDangerousBehavior: 'Self-harm or dangerous behavior',
  copyrightInfringement: 'Copyright infringement',
  unauthorizedUseOfMyContent: 'Unauthorized use of my content',
  impersonationMisleadingAttribution: 'Impersonation or misleading attribution',
  spamScam: 'Spam or scam',
  sellingRestrictedItems: 'Selling restricted items',
  falseMisleadingContent: 'False or misleading content',
  privacyViolation: 'Privacy violation',
  somethingElse: 'Something else',
  dontLikeIt: "I just don't like it",
};

/** Reasons that require the copyright sub-questions (rights holder etc.). */
export const copyrightReasonCodes = new Set(['copyrightInfringement', 'unauthorizedUseOfMyContent']);
