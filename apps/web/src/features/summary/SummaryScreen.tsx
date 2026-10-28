// Contract stub (Orchestrator). T15 builds the summary screen at SUMMARY_PATH.
import { useParams } from 'react-router';
import { Screen, useDocumentTitle } from '../../app/Screen';

export function SummaryScreen() {
  useDocumentTitle('Walk summary');
  const { walkId } = useParams();
  return (
    <Screen insetTop>
      <h1 className="font-display text-display-l font-black" data-walk-id={walkId}>
        Walk summary
      </h1>
    </Screen>
  );
}
