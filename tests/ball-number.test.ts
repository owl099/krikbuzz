import { expect, it } from 'vitest';
import { ballNumber } from '../src/shared/ballNumber.js';
import { applyDelivery, createInitialMatchState } from '../src/shared/reducer.js';
import { legal, noBall, testConfig, wide } from './fixtures/roster.js';

it('a wide or no-ball takes the number of the ball being bowled', () => {
  let state = createInitialMatchState(0, testConfig(20));
  const numbers: string[] = [];
  const deliveries = [wide(), ...Array.from({ length: 12 }, () => legal(0)), wide(), noBall(), legal(1), wide(), legal(0)];
  for (const delivery of deliveries) {
    const next = applyDelivery(state, delivery);
    numbers.push(ballNumber(next.ball));
    state = next.state;
  }
  expect(numbers.slice(0, 2)).toEqual(['0.1', '0.1']);
  expect(numbers.slice(12)).toEqual(['1.6', '2.1', '2.1', '2.1', '2.2', '2.2']);
});
