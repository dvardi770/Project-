import { css } from 'lit';

/**
 * Styles for <jewelry-configurator>.
 *
 * Stores theme the widget through these custom properties, set on the
 * element or any ancestor:
 *   --jc-font          body text           (default: the system UI font)
 *   --jc-font-display  headings and prices (default: a classic serif stack;
 *                                           a store's own web font works too)
 *   --jc-accent        buttons and selections      --jc-on-accent  text on it
 *   --jc-highlight     fine detail: selected items, step markers
 *   --jc-bg  --jc-surface  --jc-text  --jc-muted  --jc-border  --jc-radius
 *   --jc-gutter        side margin with layout="page" (default 28px)
 */
export const styles = css`
  :host {
    display: block;
    container-type: inline-size;
  }
  /*
   * The reset lives on an element inside the shadow root, not on :host. A
   * store rule such as "* { font-family: x !important }" does match the host
   * element and would win there, and its value would then inherit inward.
   * Nothing outside can match .root, so inheritance stops here.
   */
  .root {
    all: initial;
    display: block;
    font-family: var(--jc-font, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif);
    font-size: 16px;
    line-height: 1.45;
    color: var(--jc-text, #1c1b1a);
    -webkit-text-size-adjust: 100%;

    --_figures: lining-nums tabular-nums;
    --_display: var(
      --jc-font-display,
      'Cormorant Garamond',
      'Iowan Old Style',
      'Palatino Linotype',
      Palatino,
      'Book Antiqua',
      Georgia,
      serif
    );
    --_bg: var(--jc-bg, #ffffff);
    --_surface: var(--jc-surface, #f7f6f3);
    --_border: var(--jc-border, #e6e2da);
    --_muted: var(--jc-muted, #6b6862);
    --_accent: var(--jc-accent, #1c1b1a);
    --_on-accent: var(--jc-on-accent, #ffffff);
    --_gold: var(--jc-highlight, #9b7a4a);
    --_gold-soft: color-mix(in srgb, var(--_gold) 9%, var(--_bg));
    --_radius: var(--jc-radius, 12px);
    --_danger: #a4262c;
    --_stone-edge: #8795a3;
    --_shadow: rgb(28 27 26 / 0.07);
    --_ill-bg: radial-gradient(circle at 50% 38%, #ffffff 0%, #f4f2ee 62%, #ebe7e0 100%);
  }
  :host([hidden]) {
    display: none;
  }
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
  .defs {
    position: absolute;
    width: 0;
    height: 0;
    overflow: hidden;
  }
  .jc {
    background: var(--_bg);
    border: 1px solid var(--_border);
    border-radius: calc(var(--_radius) + 6px);
    box-shadow: 0 1px 2px var(--_shadow), 0 18px 48px -28px rgb(28 27 26 / 0.25);
    overflow: clip;
  }
  .body {
    padding: 28px;
  }
  h2 {
    margin: 0;
    font-family: var(--_display);
    font-size: 2rem;
    font-weight: 500;
    line-height: 1.1;
    letter-spacing: -0.005em;
    text-wrap: balance;
    outline: none;
  }
  small {
    font-size: 0.8125rem;
  }
  .muted,
  small.muted {
    color: var(--_muted);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  button,
  select,
  input {
    font: inherit;
    color: inherit;
  }
  button {
    cursor: pointer;
  }
  button:disabled {
    cursor: not-allowed;
  }
  :focus-visible {
    outline: 2px solid var(--_gold);
    outline-offset: 2px;
  }

  /* Step heading */
  .step-head {
    display: grid;
    gap: 6px;
    margin-bottom: 22px;
  }
  .eyebrow {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--_gold);
  }
  .lede {
    margin: 2px 0 0;
    color: var(--_muted);
  }
  .lede b {
    color: var(--jc-text, #1c1b1a);
    font-weight: 600;
  }
  .lede .link {
    margin-left: 6px;
  }

  /* Stepper */
  .steps {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    margin: 0;
    padding: 0 12px;
    list-style: none;
    border-bottom: 1px solid var(--_border);
  }
  .steps button {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 16px 12px;
    background: none;
    border: 0;
    text-align: left;
    color: var(--_muted);
  }
  .steps button::after {
    content: '';
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: -1px;
    height: 2px;
    background: transparent;
  }
  .steps button.current {
    color: inherit;
  }
  .steps button.current::after {
    background: var(--_gold);
  }
  .steps button.done {
    color: inherit;
  }
  .steps button:disabled {
    opacity: 0.5;
  }
  .num {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 1px solid var(--_border);
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .current .num {
    background: var(--_accent);
    border-color: var(--_accent);
    color: var(--_on-accent);
  }
  .done .num {
    background: var(--_gold-soft);
    border-color: var(--_gold);
    color: var(--_gold);
  }
  .txt {
    display: grid;
    min-width: 0;
  }
  .txt b {
    font-weight: 600;
  }
  .txt small {
    color: var(--_muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Controls */
  .field {
    display: grid;
    gap: 6px;
    font-size: 0.875rem;
  }
  .field > span {
    font-weight: 600;
  }
  .field em {
    font-weight: 400;
    font-style: normal;
    color: var(--_muted);
  }
  .field.grow {
    flex: 1 1 200px;
  }
  select,
  input[type='text'] {
    min-height: 44px;
    padding: 8px 12px;
    background: var(--_bg);
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
    width: 100%;
  }
  select:hover,
  input[type='text']:hover {
    border-color: color-mix(in srgb, var(--_accent) 30%, var(--_border));
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 14px;
    min-height: 38px;
    background: var(--_bg);
    border: 1px solid var(--_border);
    border-radius: 999px;
    font-size: 0.875rem;
    transition: border-color 0.15s, background 0.15s;
  }
  .chip:hover {
    border-color: color-mix(in srgb, var(--_accent) 40%, var(--_border));
  }
  .chip[aria-pressed='true'] {
    background: var(--_accent);
    border-color: var(--_accent);
    color: var(--_on-accent);
  }
  .chip.shape {
    padding-left: 8px;
  }
  .chip.shape .ill {
    width: 22px;
    height: 22px;
    flex: none;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 46px;
    padding: 10px 22px;
    background: var(--_accent);
    border: 1px solid var(--_accent);
    border-radius: var(--_radius);
    color: var(--_on-accent);
    font-weight: 600;
    letter-spacing: 0.01em;
    text-decoration: none;
    white-space: nowrap;
    transition: background 0.15s, border-color 0.15s, transform 0.15s;
  }
  .btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--_accent) 86%, #ffffff);
  }
  .btn.ghost {
    background: transparent;
    color: inherit;
    border-color: var(--_border);
  }
  .btn.ghost:hover:not(:disabled) {
    background: var(--_surface);
    border-color: color-mix(in srgb, var(--_accent) 30%, var(--_border));
  }
  .btn.chosen {
    background: var(--_gold);
    border-color: var(--_gold);
    color: #ffffff;
  }
  .btn.small {
    min-height: 38px;
    padding: 6px 16px;
    font-size: 0.875rem;
  }
  .btn:disabled {
    opacity: 0.45;
  }
  .link {
    padding: 0;
    background: none;
    border: 0;
    color: inherit;
    font-size: 0.8125rem;
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
    text-underline-offset: 3px;
  }
  .link:hover {
    text-decoration-color: currentColor;
  }
  .notice {
    margin: 12px 0;
    padding: 12px 14px;
    border-radius: var(--_radius);
    font-size: 0.875rem;
  }
  .notice.error {
    background: #fdf3f3;
    border: 1px solid #f0c7c9;
    color: var(--_danger);
  }
  .empty {
    padding: 36px 0;
    text-align: center;
    color: var(--_muted);
  }

  /* Illustrations */
  .ill {
    display: block;
    width: 100%;
    height: 100%;
  }

  /* Step 1 */
  .filters-row {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 16px;
    margin-bottom: 24px;
  }
  .filters-row .field {
    flex: 0 0 210px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: 18px;
  }
  .card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    align-self: start;
    border: 1px solid var(--_border);
    border-radius: calc(var(--_radius) + 2px);
    background: var(--_bg);
    overflow: hidden;
    transition: transform 0.2s, box-shadow 0.2s, border-color 0.2s;
  }
  .card:hover {
    transform: translateY(-2px);
    box-shadow: 0 14px 30px -18px rgb(28 27 26 / 0.35);
  }
  .card.selected {
    border-color: var(--_gold);
    box-shadow: 0 0 0 1px var(--_gold), 0 14px 30px -20px rgb(28 27 26 / 0.3);
  }
  .card.skeleton {
    min-height: 300px;
    background: linear-gradient(100deg, var(--_surface) 40%, #efece6 50%, var(--_surface) 60%) 0 0 / 200% 100%;
    animation: shimmer 1.4s linear infinite;
  }
  @keyframes shimmer {
    to {
      background-position: -200% 0;
    }
  }
  .card-main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
    padding: 0 0 16px;
    background: none;
    border: 0;
    text-align: left;
  }
  .card-main > :not(.thumb) {
    padding: 0 16px;
  }
  .thumb {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    margin-bottom: 12px;
    background: var(--_ill-bg);
    overflow: hidden;
  }
  .thumb > .ill {
    padding: 8%;
  }
  .thumb.small {
    flex: none;
    width: 72px;
    margin: 0;
    border-radius: 10px;
  }
  .thumb.small > .ill {
    padding: 14%;
  }
  .thumb img,
  .hero img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .card-name {
    font-family: var(--_display);
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  .card-meta {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .card-price {
    margin-top: 6px;
    font-size: 0.9375rem;
    font-variant-numeric: var(--_figures);
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 12px 16px 16px;
    border-top: 1px solid var(--_border);
  }
  .swatch {
    width: 32px;
    height: 32px;
    padding: 3px;
    background: none;
    border: 1px solid transparent;
    border-radius: 50%;
  }
  .swatch i {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    border: 1px solid rgb(0 0 0 / 0.12);
    box-shadow: inset 0 1px 2px rgb(255 255 255 / 0.7);
  }
  .swatch[aria-pressed='true'] {
    border-color: var(--_gold);
  }
  .swatch-label {
    flex-basis: 100%;
    font-size: 0.8125rem;
    color: var(--_muted);
  }

  /* Step 2 */
  .split {
    display: grid;
    grid-template-columns: 268px minmax(0, 1fr);
    gap: 28px;
    align-items: start;
  }
  .filters {
    padding: 20px;
    background: var(--_surface);
    border-radius: calc(var(--_radius) + 2px);
  }
  .filters > summary {
    display: none;
    font-weight: 600;
    cursor: pointer;
    list-style: none;
  }
  .filters > summary::-webkit-details-marker {
    display: none;
  }
  .filters-inner {
    display: grid;
    gap: 22px;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 10px;
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .filters .chip {
    background: var(--_bg);
  }
  .filters .chip[aria-pressed='true'] {
    background: var(--_accent);
  }
  .range-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .range-head output {
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
    color: var(--jc-text, #1c1b1a);
    font-variant-numeric: tabular-nums;
  }
  .track {
    position: relative;
    height: 28px;
  }
  .track::before,
  .track::after {
    content: '';
    position: absolute;
    top: 12px;
    height: 4px;
    border-radius: 2px;
  }
  .track::before {
    left: 0;
    right: 0;
    background: var(--_border);
  }
  .track::after {
    left: var(--lo);
    right: calc(100% - var(--hi));
    background: var(--_gold);
  }
  /* Two native sliders stacked: only the thumbs take pointer events. */
  .track input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 28px;
    margin: 0;
    padding: 0;
    background: none;
    border: 0;
    pointer-events: none;
    -webkit-appearance: none;
    appearance: none;
    z-index: 1;
  }
  .track input::-webkit-slider-runnable-track {
    background: none;
  }
  .track input::-moz-range-track {
    background: none;
  }
  .track input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 24px;
    height: 24px;
    margin-top: 2px;
    border-radius: 50%;
    background: var(--_bg);
    border: 2px solid var(--_gold);
    box-shadow: 0 1px 3px rgb(28 27 26 / 0.25);
    pointer-events: auto;
    cursor: grab;
  }
  .track input::-moz-range-thumb {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--_bg);
    border: 2px solid var(--_gold);
    box-shadow: 0 1px 3px rgb(28 27 26 / 0.25);
    pointer-events: auto;
    cursor: grab;
  }
  .results-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
    font-size: 0.875rem;
    color: var(--_muted);
  }
  .field.inline select {
    min-height: 38px;
    padding: 4px 10px;
    color: var(--jc-text, #1c1b1a);
  }
  .stones {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
    transition: opacity 0.15s;
  }
  .stones.loading {
    opacity: 0.55;
  }
  .stone {
    background: var(--_bg);
    border: 1px solid var(--_border);
    border-radius: calc(var(--_radius) + 2px);
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  /* The whole row opens the diamond's own page. */
  .stone-main {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 16px;
    width: 100%;
    padding: 10px 14px 10px 10px;
    background: none;
    border: 0;
    border-radius: inherit;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .stone-main:focus-visible {
    outline: 2px solid var(--_gold);
    outline-offset: 2px;
  }
  .stone-main > .btn {
    pointer-events: none;
  }
  .stone:hover {
    border-color: color-mix(in srgb, var(--_accent) 25%, var(--_border));
    box-shadow: 0 8px 22px -16px rgb(28 27 26 / 0.35);
  }
  .stone.selected {
    background: var(--_gold-soft);
    border-color: var(--_gold);
    box-shadow: 0 0 0 1px var(--_gold);
  }
  .stone-info {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .stone-info b {
    font-variant-numeric: lining-nums;
    font-family: var(--_display);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.15;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--_surface);
    border: 1px solid var(--_border);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .pill.tone {
    background: var(--_gold-soft);
    border-color: color-mix(in srgb, var(--_gold) 35%, transparent);
    color: color-mix(in srgb, var(--_gold) 80%, #000000);
  }
  .stone-price {
    font-family: var(--_display);
    font-size: 1.35rem;
    font-weight: 600;
    white-space: nowrap;
    font-variant-numeric: var(--_figures);
  }
  .more {
    width: 100%;
    margin-top: 14px;
  }

  /* Step 1: the centre stone shape the settings are shown with */
  .shape-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    margin: -6px 0 22px;
  }
  .pick-label {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .pick-label b {
    color: var(--jc-text, #1c1b1a);
    font-weight: 600;
  }

  /* Step 1: a setting's own page */
  .back {
    margin: 0 0 18px;
    font-size: 0.875rem;
  }
  .product {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: 44px;
    align-items: start;
  }
  .product-info {
    display: grid;
    gap: 24px;
  }
  .product-info header {
    display: grid;
    gap: 6px;
  }
  .product-sub {
    margin: 0;
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .product-info .lede {
    margin-top: 4px;
  }
  .pick {
    display: grid;
    gap: 10px;
  }
  .shape-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
    gap: 4px;
  }
  .shape-opt {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 8px 2px;
    background: none;
    border: 0;
    border-radius: var(--_radius);
    font-size: 0.75rem;
    color: var(--_muted);
  }
  .shape-opt .ico {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: var(--_surface);
    transition: box-shadow 0.15s, background 0.15s;
  }
  .shape-opt .ico .ill {
    width: 28px;
    height: 28px;
  }
  .shape-opt:hover .ico {
    box-shadow: 0 0 0 1px var(--_border);
  }
  .shape-opt[aria-pressed='true'] {
    color: inherit;
    font-weight: 600;
  }
  .shape-opt[aria-pressed='true'] .ico {
    background: var(--_bg);
    box-shadow: 0 0 0 1.5px var(--_accent);
  }
  .metal-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  /* One metal and two-tone line up in columns of four. */
  .metal-grid.one,
  .metal-grid.two {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 76px));
  }
  .metal-opt {
    min-width: 66px;
    height: 42px;
    padding: 0 12px;
    border: 1px solid rgb(0 0 0 / 0.12);
    border-radius: var(--_radius);
    color: rgb(0 0 0 / 0.62);
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    box-shadow: inset 0 1px 2px rgb(255 255 255 / 0.6);
    transition: box-shadow 0.15s;
  }
  .metal-opt[aria-pressed='true'] {
    color: #000;
    box-shadow: 0 0 0 2px var(--_bg), 0 0 0 3.5px var(--_accent);
  }
  /* Two-tone: the head's metal above the slender split, the band's below, each with its letter. */
  .metal-opt.two {
    position: relative;
  }
  .metal-opt.two .h,
  .metal-opt.two .b {
    position: absolute;
    font-size: 0.7rem;
    line-height: 1;
    letter-spacing: 0.04em;
  }
  .metal-opt.two .h {
    left: 9px;
    top: 7px;
  }
  .metal-opt.two .b {
    right: 9px;
    bottom: 7px;
  }
  .pick-label.sub {
    margin-top: 4px;
    font-size: 0.78rem;
    color: var(--_muted);
  }
  /* Centre stone sizes: the stone drawn to scale (by its width, which grows as the cube root of carats). */
  .sizes .ico .size {
    display: grid;
    place-items: center;
  }
  .shape-opt .ico .size .ill {
    width: calc(34px * var(--s, 0.7));
    height: calc(34px * var(--s, 0.7));
  }
  .more-settings {
    display: grid;
    justify-items: center;
    gap: 2px;
    margin-top: 10px;
  }
  .product-price {
    display: grid;
    gap: 4px;
  }
  .product-price b {
    font-family: var(--_display);
    font-size: 2.1rem;
    font-weight: 600;
    line-height: 1.1;
    font-variant-numeric: var(--_figures);
  }
  .btn.wide {
    width: 100%;
  }
  .specs {
    display: grid;
    gap: 10px;
    margin: 0;
    padding-top: 18px;
    border-top: 1px solid var(--_border);
    font-size: 0.875rem;
  }
  .specs > div {
    display: flex;
    justify-content: space-between;
    gap: 16px;
  }
  .specs dt {
    color: var(--_muted);
  }
  .specs dd {
    margin: 0;
    text-align: right;
  }

  /* Live photos: the illustration stands in while each is drawn, then the photo fades in. */
  .drawing {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    background: var(--_ill-bg);
  }
  .drawing > .ill {
    padding: 8%;
    opacity: 0.55;
  }
  .drawing > .spinner,
  .render-thumb > .spinner {
    color: var(--_muted);
  }
  .drawing > .spinner {
    position: absolute;
    right: 14px;
    bottom: 14px;
  }
  img.live {
    animation: fade-in 0.35s ease-out;
  }
  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }
  /* The 360° turns by itself; the page scrolls over it. */
  .hero iframe.spin {
    pointer-events: none;
  }

  /* Step 3 */
  .review {
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    gap: 32px;
    align-items: start;
  }
  .hero {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    background: var(--_ill-bg);
    border-radius: calc(var(--_radius) + 6px);
    overflow: hidden;
  }
  .hero > .ill {
    padding: 6%;
  }
  .hero iframe,
  .hero video {
    width: 100%;
    height: 100%;
    border: 0;
    display: block;
  }
  .hero.rendered {
    background: #fff;
  }
  .hero.rendered img {
    object-fit: contain;
  }
  /* Another site's video player: drawn at its own size (--v), scaled (--k) to fill the frame. */
  .hero.player {
    position: relative;
  }
  .hero.player > iframe {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--v, 100%);
    height: var(--v, 100%);
    transform: scale(var(--k, 1));
    transform-origin: 0 0;
  }
  .hero.player > .spinner {
    color: var(--_muted);
  }
  .render-thumbs {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 8px;
    margin-top: 10px;
  }
  .render-thumb {
    aspect-ratio: 1;
    padding: 0;
    border: 1px solid var(--_border);
    border-radius: var(--_radius);
    background: #fff;
    cursor: pointer;
    overflow: hidden;
    display: grid;
    place-items: center;
    font-weight: 600;
    font-size: 0.75rem;
    color: #3d3a35;
  }
  .render-thumb img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .render-thumb {
    position: relative;
  }
  .render-thumb .big {
    font-size: 0.875rem;
    letter-spacing: 0.02em;
  }
  .render-thumb .tag {
    position: absolute;
    left: 50%;
    bottom: 4px;
    transform: translateX(-50%);
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid #e6e3de;
    font-size: 0.625rem;
    white-space: nowrap;
  }
  .render-thumb[aria-pressed='true'] {
    border-color: var(--_gold);
    box-shadow: 0 0 0 1px var(--_gold);
  }
  .render-thumb:focus-visible {
    outline: 2px solid var(--_gold);
    outline-offset: 2px;
  }
  .caption {
    margin: 8px 0 0;
    text-align: center;
    font-size: 0.8125rem;
    color: var(--_muted);
  }
  /* Step 2: a diamond's own page; its grading report fills the photo frame. */
  .hero.doc {
    aspect-ratio: auto;
    min-height: 0;
    place-items: stretch;
    border: 1px solid var(--_border);
  }
  .report {
    display: grid;
    align-content: start;
    gap: 16px;
    padding: 26px 28px;
    text-align: left;
  }
  .report-head {
    display: grid;
    gap: 4px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--_border);
  }
  .report-head b {
    font-family: var(--_display);
    font-size: 1.3rem;
    font-weight: 600;
    font-variant-numeric: lining-nums;
    overflow-wrap: anywhere;
  }
  .report-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 24px;
    margin: 0;
  }
  .report-grid > div {
    display: grid;
    gap: 2px;
  }
  .report-grid dt {
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .report-grid dd {
    margin: 0;
    font-weight: 600;
    font-variant-numeric: lining-nums;
  }
  .report > .btn {
    justify-self: start;
  }
  .report > p {
    margin: 0;
  }
  .render-thumb .ico-doc {
    width: 46%;
    height: 46%;
    color: #8f897f;
  }
  .hero video {
    object-fit: contain;
    background: #fff;
  }
  .gallery-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-top: 12px;
  }
  .gallery-row:empty {
    display: none;
  }
  .lines {
    margin: 0;
  }
  .lines > div {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    padding: 16px 0;
    border-bottom: 1px solid var(--_border);
  }
  .lines dt {
    display: grid;
    gap: 3px;
    justify-items: start;
  }
  .lines dt b {
    font-variant-numeric: lining-nums;
    font-family: var(--_display);
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.15;
  }
  .lines dt small {
    color: var(--_muted);
  }
  .lines dd {
    margin: 0;
    font-family: var(--_display);
    font-size: 1.25rem;
    font-weight: 600;
    white-space: nowrap;
    font-variant-numeric: var(--_figures);
  }
  .lines .total {
    border-bottom: 0;
    align-items: baseline;
  }
  .lines .total dt {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--_muted);
  }
  .lines .total dd {
    font-size: 2rem;
  }
  .options {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    margin: 4px 0 14px;
    padding: 16px;
    background: var(--_surface);
    border-radius: var(--_radius);
  }
  .options .field:first-child {
    flex: 0 0 110px;
  }
  .added {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 28px 16px 36px;
    text-align: center;
  }
  .added-ill {
    position: relative;
    width: 220px;
    max-width: 100%;
    aspect-ratio: 1.2;
    margin-bottom: 8px;
    background: var(--_ill-bg);
    border-radius: 50%;
  }
  .added-ill img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 50%;
  }
  .added-ill .ill {
    padding: 8%;
  }
  .added p {
    margin: 0;
    color: var(--_muted);
  }
  .tick {
    position: absolute;
    right: 10px;
    bottom: 6px;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--_gold);
    color: #ffffff;
    font-size: 1.25rem;
    box-shadow: 0 0 0 4px var(--_bg);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 12px;
    margin-top: 16px;
  }

  /* Footer bar */
  .bar {
    position: sticky;
    bottom: 0;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 16px;
    padding: 14px 28px;
    background: color-mix(in srgb, var(--_bg) 94%, transparent);
    backdrop-filter: blur(6px);
    border-top: 1px solid var(--_border);
  }
  .bar-summary {
    display: grid;
    justify-items: end;
    min-width: 0;
    text-align: right;
  }
  .bar-summary small {
    color: var(--_muted);
  }
  .bar-summary b {
    font-family: var(--_display);
    font-size: 1.15rem;
    font-weight: 600;
    font-variant-numeric: var(--_figures);
  }
  .bar-summary > * {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bar-summary b.big {
    font-size: 1.6rem;
    line-height: 1.1;
  }
  .spinner {
    width: 16px;
    height: 16px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* layout="page": the widget is the page itself (the store's own website), edge to edge with no frame. */
  :host([layout='page']) .jc {
    border: 0;
    border-radius: 0;
    box-shadow: none;
    overflow: visible;
  }
  :host([layout='page']) .body,
  :host([layout='page']) .bar {
    padding-inline: var(--jc-gutter, 28px);
  }
  :host([layout='page']) .steps {
    padding-inline: max(0px, calc(var(--jc-gutter, 28px) - 12px));
  }

  /* The widget's own width, not the viewport's, decides the layout. */
  @container (max-width: 780px) {
    .split,
    .review,
    .product {
      grid-template-columns: minmax(0, 1fr);
    }
    .product {
      gap: 28px;
    }
    .filters {
      padding: 0;
      background: none;
    }
    .filters > summary {
      display: block;
      padding: 12px 16px;
      border: 1px solid var(--_border);
      border-radius: var(--_radius);
      background: var(--_surface);
    }
    .filters[open] > summary {
      margin-bottom: 14px;
    }
  }
  @container (max-width: 560px) {
    .body {
      padding: 18px 14px;
    }
    h2 {
      font-size: 1.6rem;
    }
    .steps {
      padding: 0;
    }
    .steps button {
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 12px 6px;
      text-align: center;
    }
    .txt small {
      display: none;
    }
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .card-main > :not(.thumb) {
      padding: 0 12px;
    }
    .card-name {
      font-size: 1.15rem;
    }
    .filters-row .field {
      flex: 1 1 100%;
    }
    .stone-main {
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: 12px;
    }
    .stone-main > .btn {
      grid-column: 1 / -1;
    }
    .report {
      padding: 18px 16px;
    }
    /* Small thumbs: the report's page icon says it alone. */
    .render-thumb .tag.doc {
      display: none;
    }
    .render-thumb .ico-doc {
      width: 60%;
      height: 60%;
    }
    .thumb.small {
      width: 60px;
    }
    .bar {
      grid-template-columns: auto minmax(0, 1fr);
      gap: 8px 10px;
      padding: 10px 14px;
    }
    /* One line of summary above a single row of buttons. */
    .bar-summary {
      grid-column: 1 / -1;
      grid-row: 1;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
      text-align: left;
    }
    .bar > span:first-child {
      display: none;
    }
    .bar .btn.primary {
      grid-column: 2;
    }
    .bar > span:first-child + .bar-summary + .btn.primary {
      grid-column: 1 / -1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    * {
      animation: none !important;
      transition: none !important;
    }
    .card:hover {
      transform: none;
    }
  }
`;
