import { expect, it } from 'vitest';
import { simulate } from './simulate';

it('finishes 2000 random 6-player games without an illegal state', () => {
  expect(simulate(6, 2000)).toBe(2000);
}, 60000);

it('finishes 6-player games with any one seat empty', () => {
  for (let seat = 0; seat < 6; seat++) expect(simulate(6, 100, [seat])).toBe(100);
}, 60000);
