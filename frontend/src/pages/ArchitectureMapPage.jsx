import { useEffect } from 'react';
import ArchitectureFlow from '../components/flow/ArchitectureFlow.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

/** Cross-system Architecture Flow — starts in Overview mode. */
export default function CrossArchitecturePage() {
  const atlas = useAtlas();
  useEffect(() => {
    atlas.setContext({
      scope: 'cross-system',
      label: 'the cross-system architecture',
      suggestions: [
        'How is the frontend connected to the backend?',
        'Which backend service accesses the orders table?',
        'Generate a high-level architecture summary',
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <h1 className="page-title">Architecture Flow</h1>
      <p className="page-sub">
        How requests, control, and data move through the system — every node and arrow verified by static analysis.
        Start in Overview, drill into Detailed, then trace any path end-to-end.
      </p>
      <ArchitectureFlow />
    </>
  );
}
