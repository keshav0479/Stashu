import { Check } from 'lucide-react';
import { Acorn } from './art';

/** Ordered stages of a running job. `current` is the index in progress. */
export function StageList({ stages, current }: { stages: string[]; current: number }) {
  return (
    <div role="status">
      <ol className="stage-list">
        {stages.map((label, index) => {
          const state = index < current ? 'done' : index === current ? 'active' : 'pending';
          return (
            <li key={label} className={`is-${state}`}>
              <span className="stage-mark" aria-hidden="true">
                {state === 'done' ? <Check size={14} strokeWidth={3} /> : null}
                {state === 'active' ? <Acorn size={18} /> : null}
              </span>
              {label}
              {state === 'active' ? '…' : ''}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
