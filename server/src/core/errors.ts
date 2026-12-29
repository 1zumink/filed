/** Ошибка, которую повтор не исправит. Текст показываем человеку как есть. */
export class FinalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Временный сбой: очередь попробует ещё раз. */
export class RetryableError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
