import TypesetterView from './views/TypesetterView';
import { WorkspaceGate } from './features/workspace/WorkspaceGate';
import './features/workspace/workspace.css';
import { ConfirmHost } from './components/ui/ConfirmDialog';

export default function App() {
  return (
    <>
      <WorkspaceGate>
        <TypesetterView />
      </WorkspaceGate>
      <ConfirmHost />
    </>
  );
}
