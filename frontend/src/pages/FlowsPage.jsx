import FlowExplorer from '../components/FlowExplorer.jsx';

/** Cross-system end-to-end flows — all endpoints from every repository. */
export default function CrossFlowsPage() {
  return (
    <>
      <h1 className="page-title">End-to-End Flows — Cross-System</h1>
      <p className="page-sub">Every indexed endpoint across all repositories, traced from consumers to tables.</p>
      <FlowExplorer />
    </>
  );
}
