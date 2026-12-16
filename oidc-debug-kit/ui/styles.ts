/**
 * Styles of the kit. Every component is `ViewEncapsulation.ShadowDom`: the host application's CSS cannot reach the kit and
 * the kit's CSS cannot leak out. Because each shadow root is separate, EVERY component needs the base styles
 * (STYLES_BASE); the colour tokens (`--odk-*`) are defined once on the two root-ish components and inherited through the
 * shadow boundaries (custom properties inherit).
 * Kept small on purpose: Angular budgets 4 kB per component style.
 */

const DARK = '--odk-bg:#14181d;--odk-fg:#e6e9ee;--odk-muted:#9aa5b1;--odk-border:#2d343c;--odk-accent:#6cb2ff;--odk-soft:#1d242c;--odk-err:#ff8a80;--odk-warn:#f5c26b;--odk-info:#7fb3ff;--odk-ok:#5fd39a;--odk-code:#1b2128';

export const STYLES_TOKENS = `
:host{all:initial;display:block;font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;color:var(--odk-fg);
--odk-bg:#fff;--odk-fg:#1b1f24;--odk-muted:#566270;--odk-border:#cfd6dd;--odk-accent:#0b5cad;--odk-soft:#eef3f9;--odk-err:#b42318;--odk-warn:#8a5a00;--odk-info:#175cd3;--odk-ok:#067647;--odk-code:#f3f5f7}
@media (prefers-color-scheme:dark){:host(:not([data-theme=light])){${DARK}}}
:host([data-theme=dark]){${DARK}}
`;

export const STYLES_BASE = `
*{box-sizing:border-box}
h2,h3,h4,p,ul,table,pre{margin:0 0 .6rem}
h3{font-size:14px}h4{font-size:13px}
.sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
button{font:inherit;color:var(--odk-fg);background:var(--odk-soft);border:1px solid var(--odk-border);border-radius:6px;padding:.25rem .6rem;cursor:pointer}
button:hover{border-color:var(--odk-accent)}
button.primary{background:var(--odk-accent);border-color:var(--odk-accent);color:var(--odk-bg)}
button.danger{border-color:var(--odk-err);color:var(--odk-err)}
button.link{border:0;background:none;color:var(--odk-accent);padding:0;text-align:left;text-decoration:underline}
:focus-visible{outline:2px solid var(--odk-accent);outline-offset:2px}
table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid var(--odk-border);padding:.2rem .4rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{color:var(--odk-muted);font-weight:600;white-space:nowrap}
code,pre{font:12px/1.4 ui-monospace,Consolas,monospace;background:var(--odk-code);border-radius:4px}
code{padding:0 .25rem}pre{padding:.4rem;overflow:auto;max-height:14rem;white-space:pre-wrap;overflow-wrap:anywhere}
.muted{color:var(--odk-muted)}.row{display:flex;flex-wrap:wrap;gap:.4rem;align-items:center;margin-bottom:.6rem}
.tag{display:inline-block;border:1px solid var(--odk-border);border-radius:999px;padding:0 .45rem;font-size:11px;white-space:nowrap}
.error{color:var(--odk-err)}.warning{color:var(--odk-warn)}.info{color:var(--odk-info)}.ok,.success{color:var(--odk-ok)}
details{margin:0 0 .6rem}summary{cursor:pointer}
textarea{width:100%;min-height:5rem;font:12px ui-monospace,Consolas,monospace;background:var(--odk-code);color:var(--odk-fg);border:1px solid var(--odk-border);border-radius:4px}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;
