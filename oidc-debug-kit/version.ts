/**
 * Single source of truth for the kit version (read by the packer `scripts/pack-debug-kit.mjs` with a regex,
 * shown in the panel footer, in every exported report and in the name of the downloaded zip).
 * Keep it a plain string literal: the packer does not execute TypeScript.
 */
export const OIDC_DEBUG_KIT_VERSION = '1.0.0';
