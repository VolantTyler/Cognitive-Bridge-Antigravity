/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Tailor from '../Tailor';
import { ASPECT_KEYS } from '../../mirror/aspects';
import { traitScores, type AspectProfile } from '../../mirror/scorer';

const writeText = vi.fn();
const aspects = Object.fromEntries(ASPECT_KEYS.map((key) => [key, {
  score: key === 'withdrawal' ? 90 : 50,
  confidence: 'high',
  evidence: [{ quote: 'I kept replaying it all night', supports: 'high' }],
}])) as unknown as AspectProfile;

const copy = () => fireEvent.click(screen.getByRole('button', { name: /Export Personality Profile|Copied/ }));

describe('Tailor export', () => {
  beforeEach(() => {
    writeText.mockReset();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  });

  it('copies the full file without quotes, and with them after the person opts in', () => {
    render(<Tailor scores={traitScores(aspects)} aspects={aspects} onNext={() => undefined} />);
    copy();
    expect(writeText.mock.lastCall?.[0]).toContain('# ALIGNMENT.md');
    expect(writeText.mock.lastCall?.[0]).not.toContain('replaying it all night');
    fireEvent.click(screen.getByLabelText(/Include short quotes/));
    copy();
    expect(writeText.mock.lastCall?.[0]).toContain('replaying it all night');
  });

  it('copies the short version for custom instructions', () => {
    render(<Tailor scores={traitScores(aspects)} aspects={aspects} onNext={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/Where will you use it/), { target: { value: 'custom' } });
    expect(screen.queryByLabelText(/Include short quotes/)).not.toBeInTheDocument();
    copy();
    expect(writeText.mock.lastCall?.[0].length).toBeLessThanOrEqual(1500);
  });

  it('shows a strong aspect whose trait average is in the middle', () => {
    render(<Tailor scores={traitScores(aspects)} aspects={aspects} onNext={() => undefined} />);
    expect(screen.getByText('High withdrawal')).toBeInTheDocument();
  });
});
