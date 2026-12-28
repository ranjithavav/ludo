import { expect, it } from 'vitest';
import { simulate } from './simulate';

it('finishes 2000 random 4-player games without an illegal state', () => {
  expect(simulate(4, 2000)).toBe(2000);
}, 60000);

it('finishes 4-player games with any one seat empty', () => {
  for (let seat = 0; seat < 4; seat++) expect(simulate(4, 100, [seat])).toBe(100);
}, 60000);
