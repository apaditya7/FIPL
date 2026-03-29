import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePlayerPoints } from '../src/services/scoring.js';

test('calculatePlayerPoints applies batting, bowling, fielding, and band bonuses', () => {
  const result = calculatePlayerPoints({
    batting: {
      runs: 50,
      balls: 35,
      fours: 4,
      sixes: 2,
      strikeRate: 142.85,
      dismissal: 'c b Archer',
    },
    bowling: {
      wickets: 4,
      overs: 4,
      maidens: 1,
      economy: 4.5,
    },
    fielding: {
      catches: 2,
      stumpings: 1,
      directRunOuts: 0,
      runOutAssists: 1,
    },
  });

  assert.deepEqual(result, {
    total: 244,
    battingPoints: 80,
    bowlingPoints: 128,
    fieldingPoints: 36,
  });
});

test('calculatePlayerPoints applies duck penalty only when dismissed', () => {
  const outForDuck = calculatePlayerPoints({
    batting: {
      runs: 0,
      balls: 3,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      dismissal: 'lbw b Bumrah',
    },
    bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
    fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
  });

  const notOutDuck = calculatePlayerPoints({
    batting: {
      runs: 0,
      balls: 1,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      dismissal: 'not out',
    },
    bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
    fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
  });

  assert.equal(outForDuck.total, -10);
  assert.equal(notOutDuck.total, 0);
});
