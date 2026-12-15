import { useEffect, useState } from 'react';
import type { Answers, Boot } from './survey/types';
import { loadBoot, submitAnswers } from './api';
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

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('d') || '';
    loadBoot(token)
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
      <SurveyForm survey={survey} recipient={boot.recipient} existing={boot.existing} draftToken={boot.token}
        submit={(answers) => submitAnswers(boot.token, answers)}
        onDone={(answers) => { setState({ view: 'done', boot, answers }); confetti(); }} />
    );
  }

  return (
    <div className="wrap">
      <Brand text={brand} />
      {body}
    </div>
  );
}
