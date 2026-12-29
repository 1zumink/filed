import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { judge, type Rule, type Verdict } from './check';

type Accept = (id: string, verdict: Verdict | null) => void;

const RULES = {
  resume: { kinds: ['pdf'], maxBytes: 1_000_000 },
  portrait: { kinds: ['jpg', 'png'], maxBytes: 700_000 },
  passport: { kinds: ['pdf'], maxBytes: 2_000_000 },
  certificate: { kinds: ['pdf', 'jpg'], maxBytes: 1_500_000 },
} satisfies Record<string, Rule>;

function useJudge(id: keyof typeof RULES, onVerdict: Accept) {
  return async (file: File | undefined) => onVerdict(id, file ? await judge(file, RULES[id]) : null);
}

function Status({ verdict }: { verdict: Verdict | null | undefined }) {
  return (
    <p className="status" data-ok={verdict ? String(verdict.ok) : undefined} aria-live="polite">
      {verdict?.text}
    </p>
  );
}

function App() {
  const [verdicts, setVerdicts] = useState<Record<string, Verdict | null>>({});
  const [late, setLate] = useState(false);
  const onVerdict: Accept = (id, verdict) => setVerdicts((all) => ({ ...all, [id]: verdict }));
  const resume = useJudge('resume', onVerdict);
  const portrait = useJudge('portrait', onVerdict);
  const passport = useJudge('passport', onVerdict);
  const certificate = useJudge('certificate', onVerdict);
  const portraitInput = useRef<HTMLInputElement>(null);

  // Поле, которое появляется уже после загрузки страницы.
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 1200);
    return () => clearTimeout(timer);
  }, []);

  const accepted = Object.values(verdicts).filter((v) => v?.ok).length;

  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <div className="field">
        <label htmlFor="resume">Резюме</label>
        <p className="hint">PDF, не более 1 МБ</p>
        <input id="resume" type="file" accept="application/pdf" onChange={(e) => resume(e.target.files?.[0])} />
        <Status verdict={verdicts.resume} />
      </div>

      <div className="field">
        {/* Сам input скрыт, видна только кнопка: самый частый приём на современных сайтах. */}
        <span className="label" id="portrait-label">Фотография</span>
        <p className="hint">JPG или PNG, до 700 КБ</p>
        <input
          ref={portraitInput}
          type="file"
          accept="image/jpeg,image/png"
          aria-labelledby="portrait-label"
          style={{ display: 'none' }}
          onChange={(e) => portrait(e.target.files?.[0])}
        />
        <button type="button" className="secondary" onClick={() => portraitInput.current?.click()}>
          Загрузить фото
        </button>
        <Status verdict={verdicts.portrait} />
      </div>

      <div className="field">
        {/* Сайт забирает файл себе и сразу чистит input. */}
        <label htmlFor="passport">Паспорт, разворот с фото</label>
        <p className="hint">PDF, max 2MB</p>
        <input
          id="passport"
          type="file"
          accept=".pdf"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            passport(file);
          }}
        />
        <Status verdict={verdicts.passport} />
      </div>

      {late && (
        <div className="field">
          <label htmlFor="certificate">Справка об отсутствии судимости</label>
          <p className="hint">PDF или JPG, до 1,5 МБ</p>
          <input id="certificate" type="file" accept=".pdf,.jpg,.jpeg" onChange={(e) => certificate(e.target.files?.[0])} />
          <Status verdict={verdicts.certificate} />
        </div>
      )}

      <p className="total" data-accepted={accepted}>Форма приняла документов: {accepted} из 4</p>
    </form>
  );
}

createRoot(document.querySelector('#root')!).render(<App />);
