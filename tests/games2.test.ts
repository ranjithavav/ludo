import { expect, it } from 'vitest';
import { simulate } from './simulate';

it('finishes 2000 random 2-player games without an illegal state', () => {
  expect(simulate(2, 2000)).toBe(2000);
}, 60000);
