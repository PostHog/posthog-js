export const EXTENSION_INTEGRITY_FILE = 'extension-integrity.js'

// The only hash a core embeds: it pins extension-integrity.js, which in turn pins every extension.
// scripts/embed-extension-integrity.mjs replaces this placeholder in the built bundles with the SHA-384
// of the final emitted file. An unreplaced placeholder is not a valid hash, so it fails closed.
export const EXTENSION_INTEGRITY_FILE_HASH = 'sha384-~extension-integrity.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~'
