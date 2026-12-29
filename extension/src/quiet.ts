// Подсказку на этом сайте закрыли: сама она больше не появляется, пока Filed не откроют значком расширения.
// Помним только имя сайта и только в этом браузере.
const key = `quiet:${location.hostname}`;

// Расширение обновили, а вкладка старая: хранилище бросает ошибку сразу, поэтому везде try.
export async function isQuiet(): Promise<boolean> {
  try { return !!(await chrome.storage.local.get(key))[key]; } catch { return false; }
}
export async function setQuiet(on: boolean): Promise<void> {
  try { await (on ? chrome.storage.local.set({ [key]: true }) : chrome.storage.local.remove(key)); } catch { /* забудем до перезагрузки */ }
}
