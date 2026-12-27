/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Mirror from '../Mirror';
import { Message } from '../../types';
import { ASPECT_KEYS } from '../../mirror/aspects';
import { interviewerPrompt, welcomeMessage } from '../../mirror/interviewPlan';
import { SCORER_SYSTEM_PROMPT } from '../../mirror/scorer';

const chatWithGeminiStream = vi.hoisted(() => vi.fn());

vi.mock('../../services/gemini', () => ({
  chatWithGeminiStream,
}));

vi.mock('../../services/firebase', () => ({
  auth: { currentUser: { uid: 'user-1', getIdToken: async () => 'test-token' } },
  db: {},
  getAppCheckToken: async () => null,
  logAnalyticsEvent: () => {},
}));

const scores = {
  openness: 50,
  conscientiousness: 40,
  extroversion: 60,
  agreeableness: 70,
  neuroticism: 30,
};

const profileReply = JSON.stringify(Object.fromEntries(ASPECT_KEYS.map((key) => (
  [key, { evidence: [{ quote: 'check on my teammate', supports: 'high' }], score: 80 }]
))));

function answeredBut(last: number): Message[] {
  const messages: Message[] = [{ role: 'model', content: `Welcome (Question 1/${last})` }];
  for (let i = 1; i < last; i += 1) {
    messages.push({ role: 'user', content: `Answer ${i} is specific.` });
    messages.push({ role: 'model', content: `Scenario (Question ${i + 1}/${last})` });
  }
  return messages;
}

function send(text: string) {
  fireEvent.change(screen.getByPlaceholderText('Respond to the scenario...'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send response' }));
}

function fiveAnswers(): Message[] {
  const messages: Message[] = [{ role: 'model', content: 'Welcome scenario (Question 1/5)' }];
  for (let i = 1; i <= 5; i += 1) {
    messages.push({ role: 'user', content: `Answer ${i} is specific.` });
    if (i < 5) messages.push({ role: 'model', content: `Scenario (Question ${i + 1}/5)` });
  }
  messages.push({
    role: 'model',
    content: `Mapping complete.\nJSON_SCORES:\n${JSON.stringify(scores)}`,
  });
  return messages;
}

function Host({ initial }: { initial: Message[] }) {
  const [messages, setMessages] = useState(initial);
  return <Mirror messages={messages} setMessages={setMessages} onComplete={vi.fn()} />;
}

describe('Mirror question gate', () => {
  beforeEach(() => {
    chatWithGeminiStream.mockReset();
  });

  it('hides scores and private notes an interviewer reply should not contain', async () => {
    chatWithGeminiStream.mockImplementation(async function* () {
      yield 'You would cancel.\n\nInternalization:\n*   **Openness:** Moderate.\nbleed_risk: x = true\n\n';
      yield `Next question: A colleague wants a new tool (Question 9/5)\nJSON_SCORES:\n${JSON.stringify(scores)}`;
    });
    render(<Host initial={[{ role: 'model', content: 'Welcome. Dirty hack or cancel? (Question 1/5)' }]} />);
    send('I cancel the demo.');

    expect(await screen.findByText(/A colleague wants a new tool \(Question 2\/5\)/)).toBeInTheDocument();
    expect(screen.queryByText(/JSON_SCORES|bleed_risk|Internalization|Moderate\./)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Proceed to Phase 2/i })).not.toBeInTheDocument();
    expect(chatWithGeminiStream).toHaveBeenCalledTimes(1);
    expect(chatWithGeminiStream.mock.calls[0][1]).toBe(interviewerPrompt(2, 5));
    expect(chatWithGeminiStream.mock.calls[0][6]).toEqual({ turnIndex: 1, isFinalTurn: false });
  });

  it.each([5, 10])('scores in a separate call after answer %i', async (last) => {
    chatWithGeminiStream.mockImplementation(async function* () {
      yield profileReply;
    });
    render(<Host initial={answeredBut(last)} />);
    send('I check on my teammate.');

    expect(await screen.findByText(/Cognitive mapping complete/)).toBeInTheDocument();
    expect(screen.queryByText(/ASPECT_PROFILE|JSON_SCORES|evidence/)).not.toBeInTheDocument();
    expect(chatWithGeminiStream).toHaveBeenCalledTimes(1);
    expect(chatWithGeminiStream.mock.calls[0][1]).toBe(SCORER_SYSTEM_PROMPT);
    expect(chatWithGeminiStream.mock.calls[0][2]).toBe('gemini-3.8-flash');
    expect(chatWithGeminiStream.mock.calls[0][6]).toEqual({ turnIndex: last, isFinalTurn: true, scoring: true });
  });

  it('retries unreadable scores once, then keeps the answer so it can be sent again', async () => {
    chatWithGeminiStream.mockImplementation(async function* () {
      yield 'I need a moment.';
    });
    render(<Host initial={answeredBut(5)} />);
    send('I check on my teammate.');

    expect(await screen.findByRole('alert')).toHaveTextContent('send it again');
    expect(chatWithGeminiStream).toHaveBeenCalledTimes(2);
    expect(screen.getByPlaceholderText('Respond to the scenario...')).toHaveValue('I check on my teammate.');
    expect(screen.queryByRole('button', { name: /Proceed to Phase 2/i })).not.toBeInTheDocument();
  });

  it('offers the length only before the first answer', async () => {
    chatWithGeminiStream.mockImplementation(async function* () {
      yield 'Noted.\n\nNext question: What now?';
    });
    render(<Host initial={[{ role: 'model', content: welcomeMessage(5) }]} />);
    expect(screen.getByRole('radio', { name: /Quick/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Full/ }));
    expect(screen.getByText(/\(Question 1\/10\)/)).toBeInTheDocument();
    send('I cancel the demo.');
    expect(await screen.findByText(/\(Question 2\/10\)/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('ignores a second Enter while the first reply is still running', async () => {
    let release: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      release = resolve;
    });
    chatWithGeminiStream.mockImplementation(async function* () {
      await started;
      yield 'A colleague wants to replace the stable tool (Question 2/5)';
    });

    render(<Host initial={[{ role: 'model', content: 'Welcome. Dirty hack or cancel? (Question 1/5)' }]} />);
    const input = screen.getByPlaceholderText('Respond to the scenario...');
    fireEvent.change(input, { target: { value: 'I cancel the demo.' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Send response' }));

    expect(chatWithGeminiStream).toHaveBeenCalledTimes(1);
    release?.();
    expect(await screen.findByText(/\(Question 2\/5\)/)).toBeInTheDocument();
    expect(chatWithGeminiStream).toHaveBeenCalledTimes(1);
  });

  it('normalizes a skipped question label from the user-turn count, including restored messages', () => {
    render(
      <Host
        initial={[
          { role: 'model', content: 'Welcome scenario (Question 4/5)' },
          { role: 'user', content: 'I ship the hack and tell them after.' },
          { role: 'model', content: 'Noted.\n\nNext question: A new scene (Question 3/5)' },
        ]}
      />,
    );

    expect(screen.getByText(/Welcome scenario \(Question 1\/5\)/)).toBeInTheDocument();
    expect(screen.getByText(/A new scene \(Question 2\/5\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Question 3\/5/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Question 4\/5/)).not.toBeInTheDocument();
  });

  it('ignores restored scores until five user answers exist, then accepts them', () => {
    const { unmount } = render(
      <Host
        initial={[
          { role: 'model', content: 'Welcome (Question 1/5)' },
          { role: 'user', content: 'I cancel.' },
          { role: 'model', content: `Done.\nJSON_SCORES:\n${JSON.stringify(scores)} (Question 3/5)` },
        ]}
      />,
    );
    expect(screen.queryByText(/Cognitive mapping complete/)).not.toBeInTheDocument();
    expect(screen.queryByText(/JSON_SCORES/)).not.toBeInTheDocument();
    expect(screen.getByText(/\(Question 2\/5\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Proceed to Phase 2/i })).not.toBeInTheDocument();
    unmount();

    render(<Host initial={fiveAnswers()} />);
    expect(screen.getByText(/Cognitive mapping complete/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Proceed to Phase 2/i })).toBeInTheDocument();
  });
});
