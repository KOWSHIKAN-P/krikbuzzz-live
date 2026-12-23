import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInningsStats,
  computeRunRate,
  formatOvers,
  runsToBucket,
  scoreBucket
} from '../src/cricket.js';
import { signToken, verifyToken } from '../src/auth.js';
import { generateDeterministicCommentary, moderateChatMessage } from '../src/ai.js';

describe('Cricket scoring & predictions unit tests', () => {
  it('formats overs using legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
  });

  it('computes run rate accurately', () => {
    assert.equal(computeRunRate(0, 0), '0.00');
    assert.equal(computeRunRate(12, 6), '12.00');
    assert.equal(computeRunRate(45, 30), '9.00');
  });

  it('computes innings stats ignoring wides/no-balls in legal balls count', () => {
    const balls = [
      {
        batter: 'Rohit',
        non_striker: 'Virat',
        bowler: 'Starc',
        runs_off_bat: 4,
        extras: 0,
        extra_type: null,
        total_runs: 4,
        legal_ball: 1,
        is_wicket: 0
      },
      {
        batter: 'Rohit',
        non_striker: 'Virat',
        bowler: 'Starc',
        runs_off_bat: 0,
        extras: 1,
        extra_type: 'wd',
        total_runs: 1,
        legal_ball: 0,
        is_wicket: 0
      },
      {
        batter: 'Rohit',
        non_striker: 'Virat',
        bowler: 'Starc',
        runs_off_bat: 6,
        extras: 0,
        extra_type: null,
        total_runs: 6,
        legal_ball: 1,
        is_wicket: 0
      }
    ];
    const stats = computeInningsStats(balls, 20);
    assert.equal(stats.runs, 11);
    assert.equal(stats.legalBalls, 2);
    assert.equal(stats.overs, '0.2');
    assert.equal(stats.fours, 1);
    assert.equal(stats.sixes, 1);
    assert.equal(stats.extras, 1);
    assert.equal(stats.batters[0].runs, 10);
    assert.equal(stats.batters[0].balls, 2);
  });

  it('maps runs to buckets and scores predictions (10 exact, 3 adjacent, 0 far)', () => {
    assert.equal(runsToBucket(0), '0-5');
    assert.equal(runsToBucket(5), '0-5');
    assert.equal(runsToBucket(6), '6-10');
    assert.equal(runsToBucket(10), '6-10');
    assert.equal(runsToBucket(11), '11+');

    assert.equal(scoreBucket('0-5', '0-5'), 10);
    assert.equal(scoreBucket('0-5', '6-10'), 3);
    assert.equal(scoreBucket('6-10', '11+'), 3);
    assert.equal(scoreBucket('0-5', '11+'), 0);
  });

  it('signs and verifies JWT tokens and rejects tampered tokens', () => {
    const token = signToken({ id: 'u1', email: 'a@b.com', name: 'A', role: 'fan' });
    const decoded = verifyToken(token);
    assert.equal(decoded.sub, 'u1');
    assert.equal(decoded.role, 'fan');
    assert.equal(verifyToken(`${token}tamper`), null);
  });

  it('moderates abusive chat and allows normal cricket banter', async () => {
    const clean = await moderateChatMessage('What a cover drive by Kohli!');
    assert.equal(clean.allowed, true);

    const abusive = await moderateChatMessage('you are a total asshole');
    assert.equal(abusive.allowed, false);
  });

  it('generates ball-data-only commentary', () => {
    const line = generateDeterministicCommentary({
      overLabel: '0.1',
      bowler: 'Bumrah',
      batter: 'Head',
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      isWicket: true,
      wicketType: 'bowled'
    });
    assert.match(line, /WICKET/);
    assert.match(line, /Bumrah/);
    assert.match(line, /Head/);
  });
});
