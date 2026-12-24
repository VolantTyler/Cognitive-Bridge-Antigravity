/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export function isStreamErrorText(text: string): boolean {
  return text.startsWith('Error connecting to');
}

interface BotTurn {
  user: string;
  aligned: string;
  unaligned: string;
}

/**
 * Each bot reads only its own earlier replies. Feeding the aligned replies
 * to the unaligned bot makes it continue in the aligned voice from turn two.
 * A turn with no reply from this bot (a failed generation) is left out.
 */
export function buildBotHistory(
  turns: BotTurn[],
  bot: 'aligned' | 'unaligned',
): Array<{ role: 'user' | 'model'; content: string }> {
  return turns
    .filter((turn) => turn[bot].trim().length > 0)
    .flatMap((turn) => [
      { role: 'user' as const, content: turn.user },
      { role: 'model' as const, content: turn[bot] },
    ]);
}
