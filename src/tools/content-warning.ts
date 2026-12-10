// Follow-up Task 3 (owner, 12-10: "we should hide reviews with cuss words, user can expand if they want"). The platform
// marks each served review and statement with contentWarning: 'profanity' | null. The tools pass it through untouched
// (no filtering here); these notes tell the model what it means.

export const REVIEW_WARNING_NOTE =
  ' Each review carries contentWarning: "profanity" when its text contains strong language, else null. The text is ' +
  'unchanged (it is what the buyer signed): show it collapsed and offer to reveal it, unless the user asks to see it.';

export const INBOX_WARNING_NOTE =
  ' A review item carries contentWarning: "profanity" when its message contains strong language, else null (other ' +
  'items: null). The message is unchanged: show it collapsed and offer to reveal it, unless the user asks to see it.';

export const STATEMENT_WARNING_NOTE =
  ' Each statement (and each old contest in a legacy statement) carries contentWarning: "profanity" when its text ' +
  'contains strong language, else null. The text and signedMessage are unchanged: show the text collapsed and offer to ' +
  'reveal it, unless the user asks to see it.';
