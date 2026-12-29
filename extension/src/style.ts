import { FONT } from './fonts';

export const TOKENS = `
  --bg: #f4f4f4; --tile: #fff; --ink: #1d1d1d; --soft: #666; --pill: #e4e4e4; --pill-on: #d8d8d8; --dark: #6b6b6b; --blue: #0033ff; --blue-on: #0029cc; --wash: #e0e7ff; --green: #17703a; --red: #c0200f; --line: #8a8a8a;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1); --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
`;

export const BASE = `
  * { box-sizing: border-box; }
  h2, h3, p, ul { margin: 0; padding: 0; }
  button, select, input { font: inherit; color: inherit; margin: 0; }
  button { border: 0; background: none; padding: 0; cursor: pointer; }
  button:disabled { cursor: default; }
  .main, .small, .dark { background: var(--blue); color: #fff; font-weight: 700; border-radius: 99px; transition: transform 140ms var(--ease-out), background-color 140ms ease; }
  .main { font-size: 16px; min-height: 50px; padding: 0 24px; } .small, .dark { font-size: 14px; min-height: 36px; padding: 0 16px; }
  .dark.bad { background: var(--dark); color: #fff; }
  .main:active:not(:disabled), .small:active:not(:disabled), .dark:active:not(:disabled), .link:active:not(:disabled) { transform: scale(.97); }
  .main:disabled, .small:disabled, .dark:disabled { background: var(--pill); color: var(--soft); }
  .link { display: inline-flex; align-items: center; background: var(--pill); color: var(--ink); border-radius: 99px; min-height: 28px; padding: 0 11px; font-size: 13px; line-height: 1.2; font-weight: 600; text-align: left; transition: transform 140ms var(--ease-out), background-color 140ms ease; }
  .link:disabled { color: var(--soft); }
  .tag { display: inline-block; background: var(--dark); color: #fff; font-size: 13px; font-weight: 700; padding: 3px 10px; border-radius: 14px; } .tag.bad { background: var(--red); }
  /* Двойное кольцо: тёмное видно на белом и сером, белое на синем. */
  :focus-visible { outline: 2.5px solid var(--ink); outline-offset: 2px; box-shadow: 0 0 0 6.5px #fff; }
  @media (hover: hover) and (pointer: fine) { .link:hover:not(:disabled) { background: var(--pill-on); } .main:hover:not(:disabled), .small:hover:not(:disabled), .dark:not(.bad):hover:not(:disabled) { background: var(--blue-on); } }
  .paper { position: relative; background: var(--tile); overflow: hidden; }
  .paper::before { content: ''; position: absolute; inset: 14% 12%; background: repeating-linear-gradient(#c4c4c4 0 1px, transparent 1px 12%); }
  .paper.drawn::before { display: none; }
  .paper canvas { display: block; width: 100%; height: 100%; }
`;

export const PANEL_CSS = `
  /* !important: иначе правило сайта вида «* { font-family: … }» сильнее нашего и протекает внутрь. */
  :host { all: initial !important; ${TOKENS.replaceAll(';', ' !important;')} position: fixed !important; right: 16px !important; bottom: 16px !important; z-index: 2147483647 !important; color-scheme: light !important;
    font: 500 15px/1.35 "${FONT}", system-ui, sans-serif !important; font-variant-numeric: tabular-nums !important; color: var(--ink) !important; }
  ${BASE}
  [hidden] { display: none !important; }

  .dock { display: flex; align-items: center; max-width: calc(100vw - 32px); padding-right: 10px; border-radius: 26px; background: var(--bg); box-shadow: 0 0 0 1px #00000014, 0 8px 24px #0000002e; transition: opacity 260ms var(--ease-out), transform 260ms var(--ease-out); }
  @starting-style { .dock { opacity: 0; transform: translateY(24px); } }
  .launcher { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 10px 10px 10px 12px; border-radius: 26px; text-align: left; font-size: 14px; line-height: 1.3; }
  .launcher .mark { width: 36px; height: 36px; flex: none; } .word b { display: block; font-size: 15px; font-weight: 700; } .word span { color: var(--soft); }
  @media (hover: hover) { .launcher:hover b { color: var(--blue); } }

  .panel { container: panel / inline-size; position: relative; width: min(var(--w, 400px), calc(100vw - 32px)); height: var(--h, auto); max-height: calc(100vh - 32px); display: flex; flex-direction: column; border-radius: 28px; background: var(--bg);
    box-shadow: 0 0 0 1px #00000014, 0 16px 48px #00000033; transform-origin: bottom right; transition: opacity 180ms var(--ease-out), transform 180ms var(--ease-out), background-color 140ms ease; }
  .panel.filled { width: min(var(--w, 780px), calc(100vw - 32px)); }
  @starting-style { .panel { opacity: 0; transform: scale(.97); } }
  .head { padding: 24px 64px 14px 24px; position: relative; flex: none; }
  .head h2 { font-size: 22px; line-height: 1.15; font-weight: 700; letter-spacing: -.015em; text-wrap: balance; }
  .head p { font-size: 14.5px; margin-top: 4px; color: var(--soft); }
  .head .glow { width: fit-content; font-weight: 600; color: var(--green); }
  .close { position: absolute; right: 18px; top: 20px; width: 36px; height: 32px; border-radius: 99px; background: var(--pill); }
  .close::before { content: ''; position: absolute; left: 12px; right: 12px; top: 15px; height: 2px; border-radius: 1px; background: currentColor; }
  @media (hover: hover) { .close:hover { background: var(--pill-on); } }
  .notice { padding: 0 20px 14px; } .notice div { background: var(--dark); color: #fff; padding: 12px 16px; border-radius: 20px; font-size: 14.5px; white-space: pre-line; }
  .notice code { display: block; font: 14px ui-monospace, monospace; margin: 6px 0 8px; user-select: all; } .notice :focus-visible { outline-color: #fff; }

  .scroll { overflow: auto; overscroll-behavior: contain; min-height: 0; scrollbar-width: thin; scrollbar-color: #c2c2c2 transparent; flex: 1 1 auto; display: flex; flex-direction: column; container-type: inline-size; } .scroll > * { flex: none; }
  .shelf { padding: 0 20px 20px; }
  .rows { display: grid; } .scroll::after { content: ''; flex: none; height: 14px; }
  /* Панель растянули: поля встают в две колонки, последнее нечётное занимает обе. */
  .form { container: form / inline-size; } .files { display: contents; } .placed { order: 1; } .surplus { order: 2; }
  @container form (min-width: 680px) { .rows { grid-template-columns: 1fr 1fr; align-items: start; } .rows > :last-child:nth-child(odd) { grid-column: 1 / -1; } }

  /* Файлы появились: слева они, справа форма, каждая колонка листается сама. */
  @container panel (min-width: 640px) {
    .filled .board { display: grid; grid-template: minmax(0, 1fr) / minmax(260px, 2fr) minmax(360px, 3fr); overflow: hidden; } .filled .board::after { display: none; }
    .filled .files, .filled .form { overflow: auto; overscroll-behavior: contain; min-height: 0; scrollbar-width: thin; scrollbar-color: #c2c2c2 transparent; padding-bottom: 14px; }
    .filled .files { display: block; border-right: 1px solid #00000014; transition: opacity 200ms var(--ease-out), transform 200ms var(--ease-out); } @starting-style { .filled .files { opacity: 0; transform: translateX(12px); } }
    .files .card { grid-template-columns: 1fr; gap: 8px; } .files .card .thumb { justify-self: start; }
  }
  .placed { padding: 14px 20px 12px; } @container panel (min-width: 640px) { .placed { padding-top: 4px; } } .placed h3 { font-size: 15px; font-weight: 700; margin: 0 4px 8px; }
  .file { display: grid; grid-template-columns: 55px minmax(0, 1fr) auto; gap: 12px; align-items: center; background: var(--tile); padding: 10px 8px 10px 12px; margin-bottom: 6px; border-radius: 22px; font-size: 13.5px; line-height: 1.3; cursor: grab; }
  .file .thumb { zoom: .6; } .file .kind { font-size: 18px; padding: 4px 9px; } .file b { font-weight: 700; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  .file p { font-size: 13px; color: var(--soft); } .file .where { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .file .where::before { content: '→ '; }
  .drop { position: relative; width: 32px; height: 32px; border-radius: 50%; } .drop::before, .drop::after { content: ''; position: absolute; left: 10px; top: 15px; width: 12px; height: 2px; border-radius: 1px; background: var(--soft); transform: rotate(45deg); } .drop::after { transform: rotate(-45deg); }
  @media (hover: hover) { .drop:hover { background: var(--pill); } }

  .grip { position: absolute; z-index: 3; touch-action: none; }
  .grip.left { left: 0; top: 0; bottom: 0; width: 8px; cursor: ew-resize; } .grip.top { top: 0; left: 0; right: 0; height: 8px; cursor: ns-resize; }
  .grip.corner { left: 0; top: 0; width: 28px; height: 28px; cursor: nwse-resize; }
  .grip.corner::before { content: ''; position: absolute; left: 11px; top: 11px; width: 11px; height: 11px; border: solid #a8a8a8; border-width: 2px 0 0 2px; border-top-left-radius: 11px; }
  .grip.corner:focus-visible { outline: none; } .grip.corner:focus-visible::before { border-color: var(--ink); border-width: 4px 0 0 4px; }

  .row { --band: 146px; position: relative; display: grid; grid-template-columns: 154px 1fr; align-items: center; }
  .hole { position: absolute; left: 80px; top: calc(var(--band) / 2); transform: translate(-50%, -50%); width: 120px; height: 134px; border-radius: 42px; background: var(--tile); pointer-events: none; transition: box-shadow 140ms ease, transform 160ms var(--ease-out); }
  @supports (corner-shape: squircle) { .hole { corner-shape: squircle; border-radius: 58px; } }
  .unknown .hole { border: 1.5px dashed var(--line); }
  .over-target .hole { box-shadow: inset 0 0 0 3px var(--blue); transform: translate(-50%, -50%) scale(1.05); }
  /* Картинку несут: из карточки её вынули, под курсором она приподнята. */
  .ghost { position: fixed; left: 0; top: 0; z-index: 5; pointer-events: none; will-change: transform; } .ghost-body { position: absolute; width: max-content; }
  .ghost .leaf { box-shadow: 0 0 0 1px #00000012, 0 18px 36px #00000047; } .blank { position: fixed; left: 0; top: 0; width: 1px; height: 1px; pointer-events: none; }
  .held.thumb, .held .thumb { opacity: 0; } .held.card, .held.file, .held.tile { background: color-mix(in srgb, var(--tile) 55%, transparent); }
  .thumb { position: relative; display: grid; place-items: center; width: 92px; height: 112px; flex: none; cursor: zoom-in; border-radius: 6px; }
  .row .thumb { position: absolute; left: 80px; top: calc(var(--band) / 2); }
  .leaf { display: block; width: 78px; height: 104px; border-radius: 3px; box-shadow: 0 0 0 1px #00000012, 0 4px 12px #0000001f; }
  /* PDF не спутать с фоткой: метка на листе, у одной страницы загнут угол, у нескольких за первой видны следующие. */
  .kind { position: absolute; left: 5px; bottom: 5px; background: var(--dark); color: #fff; font-size: 11.5px; line-height: 1; font-weight: 700; padding: 3px 7px; border-radius: 99px; }
  .pdf:not(.stack) .leaf { clip-path: polygon(0 0, calc(100% - 16px) 0, 100% 16px, 100% 100%, 0 100%); box-shadow: none; } .pdf:not(.stack) { filter: drop-shadow(0 0 1px #0000004d) drop-shadow(0 4px 6px #0000001a); }
  .pdf:not(.stack) .leaf::after { content: ''; position: absolute; right: 0; top: 0; width: 16px; height: 16px; background: linear-gradient(45deg, #dcdcdc 50%, transparent 50%); }
  .stack .leaf { transform: translate(-4px, 4px); box-shadow: 0 0 0 1px #0000001f, 4px -4px 0 0 var(--tile), 4px -4px 0 1px #00000026, 0 6px 14px #0000001f; }
  .deep .leaf { box-shadow: 0 0 0 1px #0000001f, 4px -4px 0 0 var(--tile), 4px -4px 0 1px #00000026, 8px -8px 0 0 var(--tile), 8px -8px 0 1px #00000026, 0 6px 14px #0000001f; }
  .thumb::before, .thumb::after { content: ''; position: absolute; left: 50%; top: 50%; opacity: 0; transition: opacity 140ms var(--ease-out); pointer-events: none; z-index: 1; }
  .thumb::before { width: 38px; height: 38px; margin: -19px; border-radius: 50%; background: var(--blue); box-shadow: 0 0 0 1.5px #fff, 0 2px 8px #0000002e; }
  .thumb::after { width: 14px; height: 14px; margin: -7px; background: linear-gradient(#fff 0 0) center / 14px 2px no-repeat, linear-gradient(#fff 0 0) center / 2px 14px no-repeat; }
  .thumb:focus-visible::before, .thumb:focus-visible::after { opacity: 1; }
  @media (hover: hover) { .thumb:hover::before, .thumb:hover::after { opacity: 1; } }
  @media (hover: none) { .thumb::before, .thumb::after { opacity: .85; } }
  /* Документ ещё не ужат: он больше плитки и висит над ней. */
  .thumb.above { z-index: 2; } .thumb.above .leaf { box-shadow: 0 0 0 1px #00000012, 0 12px 26px #00000033; }
  .thumb.above.pdf:not(.stack) { filter: drop-shadow(0 0 1px #0000004d) drop-shadow(0 10px 12px #00000033); }
  .thumb.above.stack .leaf { box-shadow: 0 0 0 1px #0000001f, 4px -4px 0 0 var(--tile), 4px -4px 0 1px #00000026, 0 12px 26px #00000033; }
  .thumb.above.work .leaf { animation: press 900ms var(--ease-in-out) infinite alternate; }
  .sheet .thumb:focus-visible { outline: none; } .sheet:has(.thumb:focus-visible) .hole { outline: 2.5px solid var(--ink); outline-offset: 2px; }
  .thumb.broken .leaf { background-color: #dedede; clip-path: polygon(0 0, 100% 0, 100% 46%, 84% 53%, 66% 45%, 48% 54%, 30% 46%, 14% 53%, 0 47%, 0 0, 0 53%, 14% 59%, 30% 52%, 48% 60%, 66% 51%, 84% 59%, 100% 52%, 100% 100%, 0 100%); }
  .thumb.away .leaf { visibility: hidden; }
  @keyframes press { from { transform: none; } to { transform: scale(.965); } }

  .text { grid-column: 2; position: relative; min-height: var(--band); padding: 8px 12px 8px 0; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; }
  .text h3 { font-size: 15px; line-height: 1.25; font-weight: 700; overflow-wrap: anywhere; }
  .rule, .why, .hint { font-size: 13.5px; color: var(--soft); } .text .rule { margin-top: 1px; } .text .why { margin-top: 3px; } .why[data-insert=failed] { color: var(--red); }
  .state { font-size: 13.5px; font-weight: 600; margin-top: 4px; } .state:empty { display: none; }
  /* Точка: зелёная у готового, пустая там, где файла нет, серая, пока работаем. */
  .state.done::before, .state.none::before, .state.busy::before { content: ''; display: inline-block; width: 8px; height: 8px; margin-right: 7px; border-radius: 50%; background: #b4b4b4; vertical-align: 1px; }
  .state.done { color: var(--green); } .state.done::before { background: var(--green); } .state.none::before { background: none; box-shadow: inset 0 0 0 1.5px var(--dark); }
  .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .ask { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; margin-top: 6px; font-size: 13.5px; }
  input[type=text], input[type=number], select { background: var(--tile); border: 1px solid var(--line); border-radius: 12px; min-height: 36px; padding: 0 10px; font-size: 14px; }
  .ask > span:first-child { flex-basis: 100%; } .amount { display: flex; gap: 4px; } .amount input { width: 68px; border-radius: 12px 4px 4px 12px; } .amount select { border-radius: 4px 12px 12px 4px; padding: 0 4px 0 8px; }
  .edit { margin-left: 8px; min-height: 24px; color: var(--blue); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; border-radius: 6px; white-space: nowrap; } @media (hover: hover) { .edit:hover { color: var(--blue-on); } }

  .more { grid-column: 1 / -1; position: relative; padding: 4px 20px 18px; }
  .more .steps { font-size: 13.5px; color: var(--soft); margin-bottom: 10px; } .steps b { color: var(--ink); font-weight: 700; }
  .move { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 14px; } .move select { flex: 1; min-width: 0; max-width: 100%; }

  /* Кадр: снимок целиком, лишнее притушено, рамку можно таскать. */
  .crop { grid-column: 1 / -1; position: relative; padding: 4px 20px 16px; }
  .c-stage { position: relative; overflow: hidden; margin: 0 auto; max-width: 100%; background: var(--tile); border-radius: 20px; }
  .c-stage canvas { display: block; width: 100%; height: 100%; }
  .c-frame { position: absolute; cursor: grab; touch-action: none; border-radius: 4px; box-shadow: 0 0 0 900px #f4f4f4c7, inset 0 0 0 2px #fff, 0 0 0 1.5px var(--ink); } .c-frame:active { cursor: grabbing; }
  .c-frame:focus-visible { outline: 2.5px solid var(--ink); outline-offset: -7px; }
  .c-says { font-size: 13.5px; color: var(--soft); margin: 10px 0 12px; }
  .c-slider { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 0 12px; font-size: 13.5px; color: var(--soft); margin-bottom: 4px; } .c-slider b { grid-column: 1 / -1; font-size: 14px; font-weight: 700; color: var(--ink); }
  input[type=range] { appearance: none; -webkit-appearance: none; width: 100%; height: 34px; margin: 0; background: none; cursor: pointer; border-radius: 99px; }
  input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--blue) var(--at, 0%), #d2d2d2 var(--at, 0%)); }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 24px; height: 24px; margin-top: -9px; border-radius: 50%; background: #fff; border: 2px solid var(--blue); box-shadow: 0 3px 8px #00000033; }

  .rest { padding-top: 6px; } .say { font-size: 14px; margin-bottom: 10px; } .warn { background: var(--tile); padding: 10px 14px; border-radius: 16px; }
  .pages { list-style: none; margin: 0 0 12px; padding: 3px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; max-height: 372px; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #c2c2c2 transparent; }
  .tile { background: var(--tile); border-radius: 22px; padding: 12px 6px 6px; display: flex; flex-direction: column; align-items: center; min-width: 0; cursor: grab; }
  .tile.over { outline: 3px solid var(--blue); } .tile .name { font-size: 12.5px; color: var(--soft); width: 100%; padding: 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; margin-top: 7px; }
  .shifts { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 0 2px; font-size: 14px; } .shifts b { font-weight: 700; } .shift { min-width: 34px; min-height: 32px; font-size: 16px; border-radius: 99px; } .shift:disabled { opacity: .3; }
  @media (hover: hover) { .shift:hover:not(:disabled) { background: var(--pill); } }
  .choice { list-style: none; } .choice li { display: flex; align-items: center; gap: 0 8px; padding: 5px 0; font-size: 14px; } .choice li > span { flex: 1; min-width: 0; overflow-wrap: anywhere; color: var(--soft); } .choice .link { flex: none; } .choice b { font-weight: 700; color: var(--ink); }
  .row .choice .thumb, .row .tile .thumb, .row .other .thumb { position: relative; left: auto; top: auto; }
  .other, .card { display: grid; grid-template-columns: 92px 1fr; gap: 16px; align-items: center; background: var(--tile); padding: 14px 16px; margin-bottom: 8px; border-radius: 26px; font-size: 14px; overflow-wrap: anywhere; } .other > div, .card > div { min-width: 0; } .other b, .card b { font-weight: 700; }

  .loose, .surplus, .saved { padding: 4px 20px 12px; } .loose h3, .surplus h3, .saved h3 { font-size: 15px; font-weight: 700; margin: 0 4px 8px; }
  .files.over-target, .files.over-target .loose { background: var(--wash); }
  .card { cursor: grab; } .card .move { margin-top: 8px; }
  .surplus h3 { margin-bottom: 0; } .surplus > p { font-size: 13.5px; color: var(--soft); margin: 0 4px 8px; }
  .saved button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; background: var(--tile); min-height: 48px; padding: 10px 18px; margin-bottom: 6px; border-radius: 24px; text-align: left; font-size: 14px; font-weight: 700; }
  .saved span { font-weight: 500; color: var(--soft); white-space: nowrap; }

  .foot { position: relative; z-index: 3; padding: 10px 20px 18px; flex: none; } .foot::before { content: ''; position: absolute; left: 0; right: 0; bottom: 100%; height: 18px; background: linear-gradient(to top, var(--bg), transparent); pointer-events: none; } .foot .main { width: 100%; }
  .foot .side { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 6px; margin-top: 10px; font-size: 13.5px; color: var(--soft); }
  .foot form { display: flex; gap: 8px; margin-top: 10px; } .foot form input { flex: 1; min-width: 0; border-radius: 99px; padding: 0 16px; } .foot .fine { font-size: 13.5px; color: var(--soft); margin: 6px 4px 0; }
  .panel.dropping { --bg: var(--wash); }

  @media (prefers-reduced-motion: reduce) {
    .thumb.above.work .leaf { animation: none; }
    .dock, .panel, .filled .files, .main, .small, .dark, .link { transition: opacity 180ms; transform: none !important; }
  }
`;
