import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-204.6: a PDF over MAX_PDF_BYTES is split, each part summarized, and the
// part summaries combined into one summary of at most 150 words. The SDK and
// the splitter are mocked: no test reaches the Claude API.
const sdk = vi.hoisted(() => ({ create: vi.fn() }));
const split = vi.hoisted(() => ({ splitPdf: vi.fn() }));

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: sdk.create };
  },
}));
vi.mock('../../lib/summaries/splitPdf', () => ({ splitPdf: split.splitPdf, MAX_PDF_PARTS: 8 }));
// A small stand-in for the 20 MB limit, so the tests need no 20 MB arrays.
vi.mock('../../lib/summaries/readStoredPdf', () => ({ MAX_PDF_BYTES: 1000 }));

const MAX_PDF_BYTES = 1000;
import { SUMMARY_SYSTEM_PROMPT, summarizeDocument, type SummaryInput } from '../../lib/summaries/summarize';

const PART_1 = new TextEncoder().encode('%PDF-1.4 part one');
const PART_2 = new TextEncoder().encode('%PDF-1.4 part two');

const LARGE: SummaryInput = {
  pdfBytes: new Uint8Array(MAX_PDF_BYTES + 1),
  documentType: 'Packet',
  title: 'City Council Packet',
  townName: 'Salem',
};

function textReply(text: string, stopReason = 'end_turn') {
  return { content: [{ type: 'text', text }], stop_reason: stopReason };
}

function words(marker: string, count: number): string {
  return [marker, ...Array.from({ length: count - 1 }, (_, i) => `item${i}`)].join(' ');
}

type Request = { system: string; messages: { content: { type: string; text?: string; source?: { data: string } }[] }[] };

function requests(): Request[] {
  return sdk.create.mock.calls.map((call) => call[0] as Request);
}

describe('summarizeDocument with a PDF over MAX_PDF_BYTES (SRS-204.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('SUMMARY_API_KEY', 'test-key');
    vi.stubEnv('SUMMARY_MODEL', 'test-model');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('summarizes each part, then combines the part summaries into one summary', async () => {
    split.splitPdf.mockResolvedValue({ ok: true, parts: [PART_1, PART_2] });
    sdk.create.mockImplementation(async (request: Request) => {
      const content = request.messages[0].content;
      if (content[0].type === 'document') {
        const data = Buffer.from(content[0].source!.data, 'base64').toString();
        return textReply(data.includes('part one') ? 'PART-ONE-SUMMARY' : 'PART-TWO-SUMMARY');
      }
      return textReply(words('COMBINED', 100));
    });

    const result = await summarizeDocument(LARGE);

    expect(split.splitPdf).toHaveBeenCalledWith(LARGE.pdfBytes, MAX_PDF_BYTES);
    expect(result).toEqual({ ok: true, text: words('COMBINED', 100), wordCount: 100 });
    expect(sdk.create).toHaveBeenCalledTimes(3);

    const [first, second, combine] = requests();
    for (const request of [first, second, combine]) {
      expect(request.system).toBe(SUMMARY_SYSTEM_PROMPT);
    }
    expect(first.messages[0].content[1].text).toContain('part 1 of 2');
    expect(second.messages[0].content[1].text).toContain('part 2 of 2');

    // The combine request is text only and lists the part summaries in order.
    expect(combine.messages[0].content).toHaveLength(1);
    const combineText = combine.messages[0].content[0].text!;
    expect(combineText).toContain('Document title: City Council Packet');
    expect(combineText.indexOf('PART-ONE-SUMMARY')).toBeLessThan(combineText.indexOf('PART-TWO-SUMMARY'));
  });

  it('fails without a combine request when a part is cut off', async () => {
    split.splitPdf.mockResolvedValue({ ok: true, parts: [PART_1, PART_2] });
    sdk.create.mockResolvedValueOnce(textReply('PART-ONE-SUMMARY')).mockResolvedValueOnce(textReply('partial', 'max_tokens'));

    expect(await summarizeDocument(LARGE)).toEqual({ ok: false, reason: 'cut_off' });
    expect(sdk.create).toHaveBeenCalledTimes(2);
  });

  it('rejects a combined summary over 150 words', async () => {
    split.splitPdf.mockResolvedValue({ ok: true, parts: [PART_1, PART_2] });
    sdk.create
      .mockResolvedValueOnce(textReply('PART-ONE-SUMMARY'))
      .mockResolvedValueOnce(textReply('PART-TWO-SUMMARY'))
      .mockResolvedValueOnce(textReply(words('COMBINED', 151)));

    expect(await summarizeDocument(LARGE)).toEqual({ ok: false, reason: 'over_word_limit', wordCount: 151 });
  });

  it('returns the splitter reason and sends nothing when the PDF cannot be split', async () => {
    split.splitPdf.mockResolvedValue({ ok: false, reason: 'too_large' });

    expect(await summarizeDocument(LARGE)).toEqual({ ok: false, reason: 'too_large' });
    expect(sdk.create).not.toHaveBeenCalled();
  });

  it('does not split a PDF of exactly MAX_PDF_BYTES', async () => {
    sdk.create.mockResolvedValue(textReply(words('WHOLE', 90)));

    const result = await summarizeDocument({ ...LARGE, pdfBytes: new Uint8Array(MAX_PDF_BYTES) });

    expect(result).toEqual({ ok: true, text: words('WHOLE', 90), wordCount: 90 });
    expect(split.splitPdf).not.toHaveBeenCalled();
    expect(sdk.create).toHaveBeenCalledTimes(1);
  });
});
