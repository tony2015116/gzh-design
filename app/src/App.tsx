import TypesetterView from './views/TypesetterView';
import { WorkspaceGate } from './features/workspace/WorkspaceGate';
import './features/workspace/workspace.css';

export default function App() {
  return (
    <WorkspaceGate>
      <TypesetterView />
    </WorkspaceGate>
  );
}
