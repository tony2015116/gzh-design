import { AlertTriangle } from 'lucide-react';
import { FACT_LABEL, clipFact } from '../../ai/keyFacts';
import type { ReviewKeyChange } from '../../components/editor/keyFactReview';

/**
 * 审阅栏里的「关键内容」清单：原来 → 现在（或删掉了），点一条跳到编辑器里那一处。
 * 采用或撤回之后，处理掉的那几条自动消失。
 */
export function KeyFactList({ changes, onPick }: { changes: ReviewKeyChange[]; onPick: (change: ReviewKeyChange) => void }) {
  if (!changes.length) return null;
  const shown = changes.slice(0, 8);
  return (
    <div className="wb-keyfacts" role="group" aria-label="被改动的关键内容">
      <p className="wb-keyfacts-head">
        <AlertTriangle size={13} aria-hidden="true" />
        <strong>有 {changes.length} 处关键内容被改，采用前核对一下</strong>
        <span>点一条跳过去</span>
      </p>
      <ul>
        {shown.map((change) => (
          <li key={`${change.fromA}-${change.kind}`}>
            <button type="button" onClick={() => onPick(change)} title={`${change.before}\n→ ${change.after || '（删掉了）'}`}>
              <em>{FACT_LABEL[change.kind]}</em>
              <s>{clipFact(change.before)}</s>
              <span aria-hidden="true">→</span>
              {change.after ? <ins>{clipFact(change.after)}</ins> : <i>删掉了</i>}
            </button>
          </li>
        ))}
      </ul>
      {changes.length > shown.length && <p className="wb-keyfacts-more">还有 {changes.length - shown.length} 处，用上面的 ↑ ↓ 逐处看</p>}
    </div>
  );
}
