import type { SupabaseClient } from '@supabase/supabase-js';
import type { SourceRecording } from '../sources/types';

// Saves one meeting's recording links to meeting_recordings (SRS-220.10). A link the
// meeting already has is skipped, not updated: the insert ignores a conflict on the
// table's unique key (meeting_id, recording_url), so a repeat run adds no duplicate.
// baselined_at is never sent, so a new row stays NULL until a successful check
// includes it (SRS-404.3). A link the source no longer lists is left as it is. An
// empty list changes nothing.
// Returns the number of links newly stored. Throws on a failed write.
export async function saveRecordings(
  supabase: SupabaseClient,
  meetingId: number,
  recordings: SourceRecording[],
): Promise<number> {
  const urls = [...new Set(recordings.map((recording) => recording.recordingUrl))];
  if (urls.length === 0) {
    return 0;
  }

  const rows = urls.map((recordingUrl) => ({ meeting_id: meetingId, recording_url: recordingUrl }));

  // With ignoreDuplicates only the rows actually inserted come back.
  const { data, error } = await supabase
    .from('meeting_recordings')
    .upsert(rows, { onConflict: 'meeting_id,recording_url', ignoreDuplicates: true })
    .select('recording_id');

  if (error) {
    throw new Error(`Could not save recordings: ${error.message}`);
  }

  return data?.length ?? 0;
}
