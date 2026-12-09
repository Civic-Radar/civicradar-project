// SRS-101.6, KJ, Topic description display
// SRS-108.3, KJ, Shared follows display
// One topic in the topic selection section: its checkbox, its name and, under
// the name, its description. A topic without a description shows only its name.
// A topic shared by the member's organization is checked, marked "Shared by your
// organization", and cannot be deselected.

import SharedFollowLabel from './SharedFollowLabel';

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
    <label
      className={`flex min-h-12 items-center gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50 ${
        topic.shared ? 'cursor-default' : 'cursor-pointer'
      }`}
    >
      <input
        type="checkbox"
        checked={topic.followed || Boolean(topic.shared)}
        disabled={topic.shared}
        onChange={() => onToggle(topic.topic_id)}
        aria-describedby={describedBy}
        className="h-4 w-4 shrink-0 accent-accent-strong"
      />
      <span className="min-w-0 break-words">
        <span className="block">{topic.name}</span>
        {topic.description ? (
          <span id={descriptionId} className="mt-0.5 block text-xs text-fg-muted">
            {topic.description}
          </span>
        ) : null}
        {sharedId ? <SharedFollowLabel id={sharedId} /> : null}
      </span>
    </label>
  );
}
