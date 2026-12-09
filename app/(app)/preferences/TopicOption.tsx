// SRS-101.6, KJ, Topic description display
// One topic in the topic selection section: its checkbox, its name and, under
// the name, its description. A topic without a description shows only its name.

export type TopicChoice = { topic_id: number; name: string; description?: string | null; followed: boolean };

export default function TopicOption({ topic, onToggle }: { topic: TopicChoice; onToggle: (topicId: number) => void }) {
  const descriptionId = topic.description ? `topic-description-${topic.topic_id}` : undefined;

  return (
    <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50">
      <input
        type="checkbox"
        checked={topic.followed}
        onChange={() => onToggle(topic.topic_id)}
        aria-describedby={descriptionId}
        className="h-4 w-4 shrink-0 accent-accent-strong"
      />
      <span className="min-w-0 break-words">
        <span className="block">{topic.name}</span>
        {topic.description ? (
          <span id={descriptionId} className="mt-0.5 block text-xs text-fg-muted">
            {topic.description}
          </span>
        ) : null}
      </span>
    </label>
  );
}
