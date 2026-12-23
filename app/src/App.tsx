import { useEffect, useRef, useState } from 'react';
import type { Answers, Boot } from './survey/types';
import { loadBoot, noteStarted, submitAnswers } from './api';
import { Brand, confetti, Message, Skeleton } from './components/Bits';
import { DoneView, SurveyForm } from './components/SurveyForm';

const LOAD_ERROR = { heading: 'We couldn\'t load the form', text: 'Please refresh the page. If it still doesn\'t load, contact us at support@unitegps.com.' };
const FALLBACK_INVALID = { heading: 'We couldn\'t find your link', text: 'Please use the link from your email. If it still doesn\'t work, contact us at support@unitegps.com.' };

type State =
  | { view: 'loading' }
  | { view: 'loaderror' }
  | { view: 'boot'; boot: Boot }
  | { view: 'done'; boot: Boot; answers: Answers };

/** The page a recipient sees: ?d=<token>. */
export function RespondentApp() {
  const [state, setState] = useState<State>({ view: 'loading' });
  // &preview=1 marks our own clicks (test emails, "Open their link"): nothing about them is tracked.
  const preview = useRef(new URLSearchParams(window.location.search).get('preview') === '1').current;
  // &score=4: the button they clicked in a designed email.
  const score = useRef(new URLSearchParams(window.location.search).get('score') || '').current;
  const loaded = useRef(false);
  const startedSent = useRef(false);

  useEffect(() => {
    // Exactly one load call per page open (the backend counts it as the person opening their link).
    if (loaded.current) return;
    loaded.current = true;
    const token = new URLSearchParams(window.location.search).get('d') || '';
    loadBoot(token, preview)
      .then((boot) => {
        if (!boot || !boot.view || (boot.view as string) === 'error') throw new Error('bad response');
        if (boot.survey?.title) document.title = boot.survey.title;
        setState({ view: 'boot', boot });
      })
      .catch(() => setState({ view: 'loaderror' }));
  }, []);

  useEffect(() => { window.scrollTo(0, 0); }, [state.view]);

  let body: React.ReactNode = null;
  let brand = '';
  if (state.view === 'loading') body = <Skeleton label="Loading" />;
  else if (state.view === 'loaderror') body = <Message {...LOAD_ERROR} />;
  else {
    const { boot } = state;
    const survey = boot.survey;
    brand = survey?.brand || '';
    if (boot.view === 'invalid' || !survey) body = <Message {...(survey?.messages.invalid || FALLBACK_INVALID)} />;
    else if (boot.view === 'closed') body = <Message {...survey.messages.closed} />;
    else if (state.view === 'done') body = <DoneView survey={survey} recipient={boot.recipient} answers={state.answers} />;
    else body = (
      <>
        {preview && (
          <div className="notice info preview-note" role="note">
            Preview. Opening this or starting answers isn't tracked. Submitting still saves to this person's record.
          </div>
        )}
        <SurveyForm survey={survey} recipient={boot.recipient} existing={boot.existing} draftToken={boot.token}
          pickedScore={score} submit={(answers) => submitAnswers(boot.token, answers)}
          onFirstChange={() => {
            if (startedSent.current) return;
            startedSent.current = true;
            // From here on their own changes count, so a refresh must not bring the emailed score back.
            if (score) {
              const u = new URL(window.location.href); u.searchParams.delete('score');
              window.history.replaceState(null, '', u);
            }
            noteStarted(boot.token, preview);
          }}
          onDone={(answers) => { setState({ view: 'done', boot, answers }); confetti(); }} />
      </>
    );
  }

  return (
    <div className="wrap">
      <Brand text={brand} />
      {body}
    </div>
  );
}
