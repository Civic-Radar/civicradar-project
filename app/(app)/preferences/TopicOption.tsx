// SRS-101.6, KJ, Topic description display
// SRS-108.3, KJ, Shared follows display
// One topic in the topic selection section: its checkbox, its name and, under
// the name, its description. A topic without a description shows only its name.
// A topic shared by the member's organization is checked, marked "Shared by your
// organization", and cannot be deselected.

import OptionBox from './OptionBox';
import SharedFollowLabel from './SharedFollowLabel';
import { topicDotClass } from '../../../lib/topicColors';

export type TopicChoice = {
  topic_id: number;
  name: string;
  description?: string | null;
  followed: boolean;
  shared?: boolean;
};

export default function TopicOption({ topic, onToggle }: { topic: TopicChoice; onToggle: (topicId: number) => void }) {
  const descriptionId = topic.description ? `topic-description-${topic.topic_id}` : undefined;
  const sharedId = topic.shared ? `topic-shared-${topic.topic_id}` : undefined;
  const describedBy = [descriptionId, sharedId].filter(Boolean).join(' ') || undefined;

  return (
    <OptionBox locked={topic.shared}>
      <input
        type="checkbox"
        checked={topic.followed || Boolean(topic.shared)}
        disabled={topic.shared}
        onChange={() => onToggle(topic.topic_id)}
        aria-describedby={describedBy}
        className="h-4 w-4 shrink-0 accent-accent-strong"
      />
      <span className="min-w-0 break-words">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${topicDotClass(topic.name)}`} />
          {topic.name}
        </span>
        {topic.description ? (
          <span id={descriptionId} className="mt-0.5 block text-xs text-fg-muted">
            {topic.description}
          </span>
        ) : null}
        {sharedId ? <SharedFollowLabel id={sharedId} /> : null}
      </span>
    </OptionBox>
  );
}
