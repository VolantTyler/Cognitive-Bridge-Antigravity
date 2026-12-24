import { describe, expect, it } from 'vitest';
import { buildBotHistory, isStreamErrorText } from '../playgroundUtils';

describe('isStreamErrorText', () => {
  it('detects Gemini proxy stream errors', () => {
    expect(isStreamErrorText('Error connecting to the stream.')).toBe(true);
  });

  it('detects Ollama stream errors', () => {
    expect(isStreamErrorText('Error connecting to Ollama stream: connection refused')).toBe(true);
  });

  it('ignores normal model output', () => {
    expect(isStreamErrorText('Here is an answer about connecting to ideas.')).toBe(false);
  });
});

describe('buildBotHistory', () => {
  const turns = [
    { user: 'first', aligned: 'aligned one', unaligned: 'unaligned one' },
    { user: 'second', aligned: 'aligned two', unaligned: '' },
  ];

  it('gives each bot only its own earlier replies', () => {
    expect(buildBotHistory(turns, 'aligned')).toEqual([
      { role: 'user', content: 'first' },
      { role: 'model', content: 'aligned one' },
      { role: 'user', content: 'second' },
      { role: 'model', content: 'aligned two' },
    ]);
    const unaligned = buildBotHistory(turns, 'unaligned');
    expect(unaligned.some((message) => message.content.startsWith('aligned'))).toBe(false);
    expect(unaligned[1]).toEqual({ role: 'model', content: 'unaligned one' });
  });

  it('leaves out a turn this bot never answered', () => {
    expect(buildBotHistory(turns, 'unaligned')).toEqual([
      { role: 'user', content: 'first' },
      { role: 'model', content: 'unaligned one' },
    ]);
  });
});
