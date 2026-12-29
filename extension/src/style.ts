import { FONT } from './fonts';

export const TOKENS = `
  --sheet: #ff7350; --ink: #1c0f0a; --edge: #a93a1d; --paper: #fffdf8;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1); --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
`;

export const BASE = `
  * { box-sizing: border-box; }
  h2, h3, p, ul { margin: 0; padding: 0; }
  button, select, input { font: inherit; color: inherit; margin: 0; }
  button { border: 0; background: none; padding: 0; cursor: pointer; }
  button:disabled { cursor: default; opacity: .55; }
  .main { background: var(--ink); color: #fff; font-weight: 600; font-size: 17px; min-height: 50px; padding: 0 22px; border-radius: 4px; transition: transform 140ms var(--ease-out); }
  .main:active:not(:disabled) { transform: scale(.98); }
  .link { display: inline-flex; align-items: center; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; min-height: 28px; text-align: left; }
  .tag { display: inline-block; background: var(--ink); color: #fff; font-weight: 600; padding: 1px 8px; }
  :focus-visible { outline: 3px solid var(--ink); outline-offset: 2px; border-radius: 2px; }
  @media (hover: hover) and (pointer: fine) { .link:hover { text-decoration-thickness: 2px; } }
  .paper { position: relative; background: var(--paper); overflow: hidden; }
  .paper::before { content: ''; position: absolute; inset: 14% 12%; background: repeating-linear-gradient(#8b8f93 0 1px, transparent 1px 12%); }
  .paper.drawn::before { display: none; }
  .paper canvas { display: block; width: 100%; height: 100%; }
`;

export const PANEL_CSS = `
  :host { all: initial; ${TOKENS} position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; color-scheme: light;
    font: 15px/1.35 "${FONT}", system-ui, sans-serif; color: var(--ink); }
  ${BASE}
  [hidden] { display: none !important; }

  .launcher { display: flex; align-items: stretch; height: 50px; font-weight: 600; font-size: 16px; border-radius: 6px; overflow: hidden; }
  .launcher .cut { width: 46px; position: relative; overflow: hidden; }
  .launcher .cut i { position: absolute; left: 16px; top: 13px; width: 17px; height: 24px; border-radius: 2px; box-shadow: 0 0 0 60px var(--sheet), inset 0 2px 0 var(--edge), inset 0 0 0 1px var(--edge); }
  .launcher .word { background: var(--sheet); display: flex; align-items: center; padding: 0 18px 0 4px; margin-left: -1px; }

  .panel { position: relative; width: min(var(--w, 400px), calc(100vw - 32px)); height: var(--h, auto); max-height: calc(100vh - 32px); display: flex; flex-direction: column; border-radius: 10px; overflow: hidden;
    box-shadow: 0 12px 32px #0004; transform-origin: bottom right; transition: opacity 180ms var(--ease-out), transform 180ms var(--ease-out); }
  @starting-style { .panel { opacity: 0; transform: scale(.97); } }
  .solid { background: var(--sheet); }
  .head { padding: 20px 60px 14px 24px; position: relative; flex: none; margin-bottom: -1px; z-index: 1; }
  .head h2 { font-size: 27px; line-height: 1.1; font-weight: 700; letter-spacing: -.02em; text-wrap: balance; }
  .head p { font-size: 16px; margin-top: 5px; }
  .close { position: absolute; right: 12px; top: 14px; width: 40px; height: 40px; }
  .close::before { content: ''; position: absolute; left: 11px; right: 11px; top: 19px; height: 2.5px; background: currentColor; }
  .notice { padding: 0 24px 14px; } .notice div { background: var(--ink); color: #fff; padding: 10px 12px; font-size: 14.5px; white-space: pre-line; }
  .notice code { display: block; font: 14px ui-monospace, monospace; margin: 6px 0; user-select: all; } .notice :focus-visible { outline-color: #fff; }

  .scroll { overflow: auto; overscroll-behavior: contain; min-height: 0; scrollbar-width: thin; scrollbar-color: var(--edge) var(--sheet); }

  .scroll { flex: 1 1 auto; display: flex; flex-direction: column; container-type: inline-size; } .scroll > * { flex: none; } .scroll > .fill { flex: 1 0 0; margin-top: -1px; }
  .shelf { padding: 0 24px 20px; }
  .rows { display: grid; }
  /* Панель растянули: поля встают в две колонки, последнее нечётное занимает обе. */
  @container (min-width: 680px) { .rows { grid-template-columns: 1fr 1fr; } .rows > :nth-child(even) { margin-left: -1px; } .rows > :last-child:nth-child(odd) { grid-column: 1 / -1; } }

  .grip { position: absolute; z-index: 3; touch-action: none; }
  .grip.left { left: 0; top: 0; bottom: 0; width: 8px; cursor: ew-resize; } .grip.top { top: 0; left: 0; right: 0; height: 8px; cursor: ns-resize; }
  .grip.corner { left: 0; top: 0; width: 24px; height: 24px; cursor: nwse-resize; }
  .grip.corner::before { content: ''; position: absolute; left: 7px; top: 7px; width: 9px; height: 9px; border: solid var(--ink); border-width: 2px 0 0 2px; border-top-left-radius: 3px; }

  .row { --band: 138px; position: relative; display: grid; grid-template-columns: 146px 1fr; align-items: center; margin-top: -1px; }
  .sheet { position: absolute; inset: 0; overflow: hidden; }
  .hole { position: absolute; left: 76px; top: calc(var(--band) / 2); transform: translate(-50%, -50%); width: 102px; height: 122px; border-radius: 3px; pointer-events: none;
    box-shadow: 0 0 0 900px var(--sheet), inset 0 2px 0 var(--edge), inset 0 0 0 1.5px var(--edge); }
  .unknown .hole { box-shadow: 0 0 0 900px var(--sheet); outline: 2px dashed var(--ink); outline-offset: -1px; }
  .over-target .hole { box-shadow: 0 0 0 900px #ff8c6d, inset 0 0 0 4px var(--ink); }
  .thumb { position: relative; display: grid; place-items: center; width: 92px; height: 112px; flex: none; cursor: zoom-in; }
  .row .thumb { position: absolute; left: 76px; top: calc(var(--band) / 2); }
  .leaf { display: block; width: 78px; height: 104px; box-shadow: 0 0 0 1px #0003; }
  /* PDF не спутать с фоткой: метка на листе, у одной страницы загнут угол, у нескольких за первой видны следующие. */
  .kind { position: absolute; left: 0; bottom: 0; background: var(--ink); color: #fff; font-size: 12px; line-height: 1; font-weight: 700; padding: 3px 5px; }
  .pdf:not(.stack) .leaf { clip-path: polygon(0 0, calc(100% - 16px) 0, 100% 16px, 100% 100%, 0 100%); box-shadow: none; } .pdf:not(.stack) { filter: drop-shadow(0 0 1px #0009); }
  .pdf:not(.stack) .leaf::after { content: ''; position: absolute; right: 0; top: 0; width: 16px; height: 16px; background: linear-gradient(45deg, #cfc4b4 50%, transparent 50%); box-shadow: 0 0 0 1px #0005; }
  .stack .leaf { transform: translate(-4px, 4px); box-shadow: 0 0 0 1px #0005, 4px -4px 0 0 var(--paper), 4px -4px 0 1px #0006; }
  .deep .leaf { box-shadow: 0 0 0 1px #0005, 4px -4px 0 0 var(--paper), 4px -4px 0 1px #0006, 8px -8px 0 0 var(--paper), 8px -8px 0 1px #0006; }
  .thumb::before, .thumb::after { content: ''; position: absolute; left: 50%; top: 50%; opacity: 0; transition: opacity 140ms var(--ease-out); pointer-events: none; z-index: 1; }
  .thumb::before { width: 38px; height: 38px; margin: -19px; border-radius: 50%; background: var(--ink); }
  .thumb::after { width: 16px; height: 16px; margin: -8px; background: linear-gradient(#fff 0 0) center / 16px 2.5px no-repeat, linear-gradient(#fff 0 0) center / 2.5px 16px no-repeat; }
  .thumb:focus-visible::before, .thumb:focus-visible::after { opacity: 1; }
  @media (hover: hover) { .thumb:hover::before, .thumb:hover::after { opacity: 1; } }
  @media (hover: none) { .thumb::before, .thumb::after { opacity: .85; } }
  .thumb.above { z-index: 2; } .thumb.above .leaf { box-shadow: 0 8px 18px #0005, 0 0 0 1px #0002; }
  .thumb.above.pdf:not(.stack) { filter: drop-shadow(0 6px 8px #0006); }
  .thumb.above.stack .leaf { box-shadow: 0 0 0 1px #0005, 4px -4px 0 0 var(--paper), 4px -4px 0 1px #0006, 8px 8px 18px #0005; }
  .thumb.above.work .leaf { animation: press 900ms var(--ease-in-out) infinite alternate; }
  .sheet .thumb:focus-visible { outline: none; } .sheet:has(.thumb:focus-visible) .hole { outline: 3px solid var(--ink); outline-offset: 2px; }
  .thumb.broken .leaf { clip-path: polygon(0 0, 100% 0, 100% 46%, 84% 53%, 66% 45%, 48% 54%, 30% 46%, 14% 53%, 0 47%, 0 0, 0 53%, 14% 59%, 30% 52%, 48% 60%, 66% 51%, 84% 59%, 100% 52%, 100% 100%, 0 100%); }
  .card .thumb.broken .leaf { background-color: #efe7d8; }
  .thumb.away .leaf { visibility: hidden; }
  @keyframes press { from { transform: none; } to { transform: scale(.965); } }

  .text { grid-column: 2; position: relative; min-height: var(--band); padding: 10px 20px 10px 0; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; }
  .text h3 { font-size: 16.5px; line-height: 1.25; font-weight: 700; overflow-wrap: anywhere; }
  .text .rule { font-size: 14px; } .text .state { font-weight: 600; margin-top: 2px; }
  .text .why { font-size: 14px; margin-top: 3px; }
  .acts { display: flex; flex-wrap: wrap; gap: 0 14px; margin-top: 2px; }
  .ask { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; margin-top: 4px; font-size: 14px; }
  input[type=text], input[type=number], select { background: var(--paper); border: 1.5px solid var(--ink); border-radius: 3px; min-height: 36px; padding: 0 8px; }
  .ask input { width: 74px; } .small { background: var(--ink); color: #fff; font-weight: 600; padding: 0 12px; min-height: 36px; border-radius: 3px; }

  .more { grid-column: 1 / -1; position: relative; padding: 4px 24px 18px; }
  .more .steps { font-size: 14px; margin-bottom: 10px; list-style: none; }
  .move { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; } .move select { flex: 1; min-width: 0; max-width: 100%; }

  /* Кадр: снимок целиком, лишнее притушено, рамку можно таскать. */
  .crop { grid-column: 1 / -1; position: relative; padding: 4px 24px 16px; }
  .c-stage { position: relative; overflow: hidden; margin: 0 auto; max-width: 100%; background: var(--paper); border-radius: 2px; }
  .c-stage canvas { display: block; width: 100%; height: 100%; }
  .c-frame { position: absolute; cursor: grab; touch-action: none; box-shadow: 0 0 0 900px #1c0f0ab8, inset 0 0 0 2.5px #fff; } .c-frame:active { cursor: grabbing; }
  .c-frame:focus-visible { outline: 3px solid var(--ink); outline-offset: -6px; }
  .c-says { font-size: 14px; margin: 8px 0 10px; }
  .c-slider { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 0 10px; font-size: 14px; margin-bottom: 6px; } .c-slider b { grid-column: 1 / -1; font-weight: 600; }
  input[type=range] { appearance: none; -webkit-appearance: none; width: 100%; height: 32px; margin: 0; background: none; cursor: pointer; }
  input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: var(--paper); box-shadow: inset 0 1.5px 0 var(--edge), inset 0 0 0 1px var(--edge); }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 26px; margin-top: -10px; border-radius: 3px; background: var(--ink); }

  .rest { padding-top: 0; } .say { font-size: 14.5px; margin-bottom: 10px; } .warn { background: var(--paper); padding: 8px 10px; }
  .pages { list-style: none; margin: 0 0 12px; padding: 3px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; max-height: 372px; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--edge) var(--sheet); }
  .tile { background: var(--paper); border-radius: 2px; padding: 8px 6px 4px; display: flex; flex-direction: column; align-items: center; min-width: 0; cursor: grab; }
  .tile.over { outline: 3px solid var(--ink); } .tile .name { font-size: 13.5px; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; margin-top: 5px; }
  .shifts { display: flex; align-items: center; justify-content: space-between; width: 100%; } .shift { min-width: 34px; min-height: 32px; font-size: 17px; } .shift:disabled { opacity: .3; }
  .ways { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin-bottom: 8px; } .ways .small { min-height: 42px; padding: 0 16px; border-radius: 4px; }
  .choice { list-style: none; } .choice li { display: flex; align-items: center; gap: 0 12px; padding: 4px 0; border-top: 1px solid var(--edge); font-size: 14.5px; } .choice li > span { flex: 1; min-width: 0; overflow-wrap: anywhere; } .choice .link { flex: none; } .choice b { font-weight: 600; }
  .row .choice .thumb, .row .tile .thumb, .row .other .thumb { position: relative; left: auto; top: auto; }
  .other { display: grid; grid-template-columns: 92px 1fr; gap: 14px; align-items: center; background: var(--paper); padding: 10px 12px; margin-bottom: 8px; border-radius: 2px; overflow-wrap: anywhere; } .other > div { min-width: 0; } .other .state { font-weight: 600; } .other .why { font-size: 14px; }

  .loose { padding: 4px 24px 12px; } .loose h3 { font-size: 16.5px; margin-bottom: 8px; }
  .loose.over-target { background: #ff8c6d; }
  .card { background: var(--paper); padding: 10px 12px; margin-bottom: 8px; cursor: grab; border-radius: 2px; overflow-wrap: anywhere; display: grid; grid-template-columns: 92px 1fr; gap: 14px; align-items: center; } .card > div { min-width: 0; }
  .card b { font-weight: 600; } .card .hint { font-size: 14px; } .card .move { margin-top: 8px; }

  .surplus { padding: 8px 24px 14px; } .surplus h3 { font-size: 16.5px; } .surplus > p { font-size: 14px; margin-bottom: 8px; }
  .saved { padding: 6px 24px 14px; } .saved h3 { font-size: 16px; margin-bottom: 6px; }
  .saved button { display: flex; justify-content: space-between; gap: 12px; width: 100%; background: var(--paper); padding: 10px 12px; margin-bottom: 6px; border-radius: 2px; text-align: left; font-weight: 600; }
  .saved span { font-weight: 400; white-space: nowrap; }

  .foot { padding: 14px 24px 18px; flex: none; margin-top: -1px; } .foot .main { width: 100%; }
  .foot .side { display: flex; flex-wrap: wrap; gap: 0 18px; margin-top: 8px; font-size: 14.5px; }
  .foot form { display: flex; gap: 8px; margin-top: 10px; } .foot form input { flex: 1; min-width: 0; } .foot .fine { font-size: 14px; margin-top: 6px; }
  .panel.dropping .solid { background: #ff8c6d; }

  @media (prefers-reduced-motion: reduce) {
    .thumb.above.work .leaf { animation: none; }
    .panel, .main { transition: opacity 180ms; transform: none !important; }
  }
`;
