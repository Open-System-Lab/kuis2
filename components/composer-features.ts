/**
 * Product composer switches (owner ask 2026-12-25, dictation re-enabled):
 * Dictate (mic) is on unless the build sets NEXT_PUBLIC_COMPOSER_DICTATION=0.
 * File-upload (paperclip, file pickers, file drops) stays off unless set to "1".
 */
export const COMPOSER_DICTATION_ENABLED = process.env.NEXT_PUBLIC_COMPOSER_DICTATION !== "0";
export const COMPOSER_ATTACH_ENABLED = process.env.NEXT_PUBLIC_COMPOSER_ATTACH === "1";
