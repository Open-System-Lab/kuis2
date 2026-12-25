/**
 * Product composer switches (owner ask 2026-12-25): Dictate (mic) and
 * file-upload (paperclip, file pickers, file drops) are off in the rendered
 * product. Keep the code paths; a flag set to "1" re-enables (default off, matching the build env "0").
 */
export const COMPOSER_DICTATION_ENABLED = process.env.NEXT_PUBLIC_COMPOSER_DICTATION === "1";
export const COMPOSER_ATTACH_ENABLED = process.env.NEXT_PUBLIC_COMPOSER_ATTACH === "1";
